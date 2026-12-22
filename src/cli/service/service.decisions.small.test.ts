import { describe, expect, test } from "bun:test";

import type { DataLockState } from "@/cli/service/data-lock";
import type { ServerAnswer } from "@/cli/service/host";
import { refusalOf } from "@/cli/service/rejection.test-support";
import {
  FACTORY_BUSY,
  FACTORY_IDLE,
  FACTORY_WORKING,
  type FakeLaunchdState,
  installedPlist,
  type Operation,
  runOperation,
  TARGET,
  UNIT,
} from "@/cli/service/service.test-support";

// 操作ごとの、状態と結果の表。
// どの行も、`launchctl` の呼び出しと、ファイルへの書き込みの両方を確かめる。
// 断る行は、`launchctl` の問い合わせ(print)のほかに、何も呼ばず、何も書かない。

const PRINT = `print ${TARGET}`;
const BOOTOUT = `bootout ${TARGET}`;
const ENABLE = `enable ${TARGET}`;
const DISABLE = `disable ${TARGET}`;
const BOOTSTRAP = `bootstrap gui/501 ${UNIT}`;
const KICKSTART = `kickstart ${TARGET}`;

// launchd の状態の、5つの見本。
const NOT_LOADED: Partial<FakeLaunchdState> = {};
const RUNNING: Partial<FakeLaunchdState> = { loaded: true, running: true };
const STOPPED: Partial<FakeLaunchdState> = { loaded: true, running: false };
const UNKNOWN: Partial<FakeLaunchdState> = { loaded: true, unreadable: true };

// 定義のファイルの、3つの見本。
const PLIST_OK = { [UNIT]: installedPlist() };
const PLIST_BAD = { [UNIT]: "this is not a plist" };
const PLIST_NONE = {};

// サーバーの答えの、5つの見本。
const NONE: ServerAnswer = { kind: "none" };
const TIMEOUT: ServerAnswer = { kind: "unknown", reason: "timeout" };
const NOT_FACTORY: ServerAnswer = { kind: "unknown", reason: "not-factory" };
const ERROR: ServerAnswer = { kind: "unknown", reason: "error" };
const UNAUTHORIZED: ServerAnswer = { kind: "unknown", reason: "unauthorized" };

const NO_WRITES: string[] = [];

describe("the run guard of stop, restart, uninstall and a reloading install", () => {
  // 動いているサービスの、止める操作の前の確かめ。
  const OPERATIONS: readonly (readonly [Operation, string])[] = [
    ["stop", DISABLE],
    ["restart", BOOTOUT],
    ["uninstall", BOOTOUT],
    ["install", BOOTOUT],
  ];
  // 答え、`--now` なしの結果、断るときの文。
  const ANSWERS: readonly (readonly [
    string,
    ServerAnswer,
    string | undefined,
  ])[] = [
    ["nobody answers (refused)", NONE, undefined],
    ["an idle factory server", FACTORY_IDLE, undefined],
    ["a run in progress", FACTORY_BUSY, "実行が進行中です"],
    [
      "a process that is not a run",
      FACTORY_WORKING,
      "ファクトリーの処理が動いています",
    ],
    ["a timeout", TIMEOUT, "時間内に答えませんでした"],
    [
      "an answer that is not the factory",
      NOT_FACTORY,
      "答えを読めませんでした",
    ],
    ["an error answer", ERROR, "エラーで答えました"],
    [
      "a refused access key",
      UNAUTHORIZED,
      "アクセスキーを受け付けませんでした",
    ],
  ];
  const CASES = OPERATIONS.flatMap(([operation, marker]) =>
    ANSWERS.flatMap(([label, answer, refusal]) => [
      { operation, marker, label, answer, refusal, now: false },
      { operation, marker, label, answer, refusal: undefined, now: true },
    ]),
  );

  test.each(CASES)(
    "$operation with $label (now: $now)",
    async ({ operation, marker, answer, refusal, now }) => {
      const run = runOperation(
        operation,
        {
          launchd: RUNNING,
          texts: {
            [UNIT]: installedPlist(
              operation === "install" ? { LANG: "C" } : {},
            ),
          },
          server: answer,
          portHeld: true,
        },
        { now },
      );
      if (refusal === undefined) {
        await run.result;
        expect(run.launchd.calls).toContain(marker);
        return;
      }
      const error = await refusalOf(run.result);
      expect([
        error.message.includes(refusal),
        run.launchd.calls,
        run.memory.log,
      ]).toEqual([true, [PRINT], NO_WRITES]);
    },
  );
});

describe("stop by the state of the plist and of the job", () => {
  type Row = {
    plist: Record<string, string>;
    launchd: Partial<FakeLaunchdState>;
    outcome: "refused" | "stopped";
  };
  const ROWS: readonly (readonly [string, Row])[] = [
    [
      "no plist, not loaded",
      { plist: PLIST_NONE, launchd: NOT_LOADED, outcome: "refused" },
    ],
    [
      "no plist, running",
      { plist: PLIST_NONE, launchd: RUNNING, outcome: "stopped" },
    ],
    [
      "no plist, stopped",
      { plist: PLIST_NONE, launchd: STOPPED, outcome: "stopped" },
    ],
    [
      "no plist, unknown state",
      { plist: PLIST_NONE, launchd: UNKNOWN, outcome: "stopped" },
    ],
    [
      "bad plist, not loaded",
      { plist: PLIST_BAD, launchd: NOT_LOADED, outcome: "stopped" },
    ],
    [
      "bad plist, running",
      { plist: PLIST_BAD, launchd: RUNNING, outcome: "stopped" },
    ],
    [
      "bad plist, unknown state",
      { plist: PLIST_BAD, launchd: UNKNOWN, outcome: "stopped" },
    ],
    [
      "good plist, not loaded",
      { plist: PLIST_OK, launchd: NOT_LOADED, outcome: "stopped" },
    ],
    [
      "good plist, running",
      { plist: PLIST_OK, launchd: RUNNING, outcome: "stopped" },
    ],
    [
      "good plist, stopped",
      { plist: PLIST_OK, launchd: STOPPED, outcome: "stopped" },
    ],
  ];

  test.each(ROWS)("%s", async (_label, row) => {
    const run = runOperation("stop", {
      texts: row.plist,
      launchd: row.launchd,
    });
    if (row.outcome === "refused") {
      await refusalOf(run.result);
      expect([run.launchd.calls, run.memory.log]).toEqual([[PRINT], NO_WRITES]);
      return;
    }
    await run.result;
    expect([run.launchd.calls, run.memory.log]).toEqual([
      [PRINT, DISABLE, BOOTOUT],
      NO_WRITES,
    ]);
  });
});

describe("uninstall by the state of the plist and of the job", () => {
  type Row = {
    plist: Record<string, string>;
    launchd: Partial<FakeLaunchdState>;
    calls: string[];
    writes: string[];
  };
  const REMOVE = [`remove ${UNIT}`];
  const ROWS: readonly (readonly [string, Row])[] = [
    [
      "no plist, not loaded",
      { plist: PLIST_NONE, launchd: NOT_LOADED, calls: [PRINT], writes: [] },
    ],
    [
      "no plist, running",
      {
        plist: PLIST_NONE,
        launchd: RUNNING,
        calls: [PRINT, BOOTOUT],
        writes: REMOVE,
      },
    ],
    [
      "bad plist, not loaded",
      { plist: PLIST_BAD, launchd: NOT_LOADED, calls: [PRINT], writes: REMOVE },
    ],
    [
      "bad plist, running",
      {
        plist: PLIST_BAD,
        launchd: RUNNING,
        calls: [PRINT, BOOTOUT],
        writes: REMOVE,
      },
    ],
    [
      "bad plist, unknown state",
      {
        plist: PLIST_BAD,
        launchd: UNKNOWN,
        calls: [PRINT, BOOTOUT],
        writes: REMOVE,
      },
    ],
    [
      "good plist, not loaded",
      { plist: PLIST_OK, launchd: NOT_LOADED, calls: [PRINT], writes: REMOVE },
    ],
    [
      "good plist, running",
      {
        plist: PLIST_OK,
        launchd: RUNNING,
        calls: [PRINT, BOOTOUT],
        writes: REMOVE,
      },
    ],
    [
      "good plist, stopped",
      {
        plist: PLIST_OK,
        launchd: STOPPED,
        calls: [PRINT, BOOTOUT],
        writes: REMOVE,
      },
    ],
  ];

  test.each(ROWS)("%s", async (_label, row) => {
    const run = runOperation("uninstall", {
      texts: row.plist,
      launchd: row.launchd,
    });
    await run.result;

    expect([run.launchd.calls, run.memory.log]).toEqual([
      row.calls,
      row.writes,
    ]);
  });
});

describe("start and restart by the state of the plist and of the job", () => {
  type Row = {
    plist: Record<string, string>;
    launchd: Partial<FakeLaunchdState>;
    start: string[] | string;
    restart: string[] | string;
  };
  const FRESH = [PRINT, ENABLE, BOOTSTRAP, PRINT];
  const RELOAD = [PRINT, BOOTOUT, PRINT, ENABLE, BOOTSTRAP, PRINT];
  // 文字列は、断る文(の一部)。配列は、`launchctl` の呼び出し。
  const ROWS: readonly (readonly [string, Row])[] = [
    [
      "no plist",
      {
        plist: PLIST_NONE,
        launchd: NOT_LOADED,
        start: "入っていません",
        restart: "入っていません",
      },
    ],
    [
      "no plist, but running",
      {
        plist: PLIST_NONE,
        launchd: RUNNING,
        start: "入っていません",
        restart: "入っていません",
      },
    ],
    [
      "bad plist",
      {
        plist: PLIST_BAD,
        launchd: NOT_LOADED,
        start: "読めません",
        restart: "読めません",
      },
    ],
    [
      "good plist, not loaded",
      { plist: PLIST_OK, launchd: NOT_LOADED, start: FRESH, restart: FRESH },
    ],
    [
      "good plist, stopped",
      {
        plist: PLIST_OK,
        launchd: STOPPED,
        start: [PRINT, KICKSTART, PRINT],
        restart: RELOAD,
      },
    ],
    [
      "good plist, running",
      { plist: PLIST_OK, launchd: RUNNING, start: [PRINT], restart: RELOAD },
    ],
    [
      "good plist, unknown state",
      {
        plist: PLIST_OK,
        launchd: UNKNOWN,
        start: [PRINT, KICKSTART, PRINT],
        restart: RELOAD,
      },
    ],
  ];

  test.each(ROWS)("start: %s", async (_label, row) => {
    const run = runOperation("start", {
      texts: row.plist,
      launchd: row.launchd,
    });
    if (typeof row.start === "string") {
      const error = await refusalOf(run.result);
      expect([
        error.message.includes(row.start),
        run.launchd.calls.length <= 1,
        run.memory.log,
      ]).toEqual([true, true, NO_WRITES]);
      return;
    }
    await run.result;
    expect(run.launchd.calls).toEqual(row.start);
  });

  test.each(ROWS)("restart: %s", async (_label, row) => {
    const run = runOperation("restart", {
      texts: row.plist,
      launchd: row.launchd,
    });
    if (typeof row.restart === "string") {
      const error = await refusalOf(run.result);
      expect([
        error.message.includes(row.restart),
        run.launchd.calls.length <= 1,
        run.memory.log,
      ]).toEqual([true, true, NO_WRITES]);
      return;
    }
    await run.result;
    expect(run.launchd.calls).toEqual(row.restart);
  });
});

describe("the database lock and the port for install, start and restart", () => {
  type Row = {
    other: Record<number, ServerAnswer>;
    lock: DataLockState;
    held: boolean;
    refusal: string | undefined;
  };
  const HELD_BY_OTHER: DataLockState = {
    kind: "held",
    holder: {
      pid: 777,
      startedAt: "2026-12-18T01:02:03.000Z",
      port: 23501,
      checkout: "/Users/example/other",
      tag: null,
      commit: null,
    },
  };
  const FREE: DataLockState = { kind: "free" };
  const ROWS: readonly (readonly [string, Row])[] = [
    [
      "nothing else",
      { other: {}, lock: FREE, held: false, refusal: undefined },
    ],
    [
      "a server that holds the database",
      {
        other: {},
        lock: HELD_BY_OTHER,
        held: false,
        refusal: "ほかのサーバーがデータベースを使っています",
      },
    ],
    [
      "a holder that is not known",
      {
        other: {},
        lock: { kind: "held", holder: undefined },
        held: false,
        refusal: "ほかのサーバーがデータベースを使っています",
      },
    ],
    [
      "a lock that cannot be read",
      {
        other: {},
        lock: { kind: "unknown" },
        held: false,
        refusal: "確かめられませんでした",
      },
    ],
    [
      "a factory server on a port of bun dev",
      {
        other: { 23501: FACTORY_IDLE },
        lock: FREE,
        held: false,
        refusal: undefined,
      },
    ],
    [
      "a busy factory server on 23505",
      {
        other: { 23505: FACTORY_BUSY },
        lock: FREE,
        held: false,
        refusal: undefined,
      },
    ],
    [
      "a timeout on 23500",
      {
        other: { 23500: TIMEOUT },
        lock: FREE,
        held: false,
        refusal: undefined,
      },
    ],
    [
      "a server error on 23504",
      { other: { 23504: ERROR }, lock: FREE, held: false, refusal: undefined },
    ],
    [
      "an answer that is not the factory on 23500",
      {
        other: { 23500: NOT_FACTORY },
        lock: FREE,
        held: false,
        refusal: undefined,
      },
    ],
    [
      "another process holds the port",
      {
        other: {},
        lock: FREE,
        held: true,
        refusal: "ポート 23500 を、ほかのプロセス",
      },
    ],
  ];

  const OPERATIONS: readonly (readonly [Operation, Record<string, string>])[] =
    [
      ["install", PLIST_NONE],
      ["start", PLIST_OK],
      ["restart", PLIST_OK],
    ];

  describe.each(OPERATIONS)("%s", (operation, plist) => {
    test.each(ROWS)("%s", async (_label, row) => {
      const run = runOperation(operation, {
        texts: plist,
        otherServers: row.other,
        databaseLock: row.lock,
        portHeld: row.held,
      });
      if (row.refusal === undefined) {
        await run.result;
        expect(run.launchd.calls).toContain(BOOTSTRAP);
        return;
      }
      const error = await refusalOf(run.result);
      expect([
        error.message.includes(row.refusal),
        run.launchd.calls.some((call) => call.startsWith("bootstrap")),
        run.memory.log.filter((entry) => !entry.startsWith("mkdir")),
      ]).toEqual([true, false, NO_WRITES]);
    });
  });
});

describe("install by the plist that is there and the job that is loaded", () => {
  const SAME = async () => {
    const first = runOperation("install");
    await first.result;
    return { [UNIT]: first.memory.texts.get(UNIT) ?? "" };
  };

  type Row = {
    plist: () => Promise<Record<string, string>>;
    launchd: Partial<FakeLaunchdState>;
    calls: string[];
    wrote: boolean;
    says: string;
  };
  const FRESH = [PRINT, ENABLE, BOOTSTRAP, PRINT];
  const RELOAD = [PRINT, BOOTOUT, PRINT, ENABLE, BOOTSTRAP, PRINT];
  const CHANGED = async () => ({ [UNIT]: installedPlist({ LANG: "C" }) });
  const NOTHING = async () => ({});
  const ROWS: readonly (readonly [string, Row])[] = [
    [
      "no plist, not loaded",
      {
        plist: NOTHING,
        launchd: NOT_LOADED,
        calls: FRESH,
        wrote: true,
        says: "サービスを入れました",
      },
    ],
    [
      "the same plist, running",
      {
        plist: SAME,
        launchd: RUNNING,
        calls: [PRINT],
        wrote: false,
        says: "変更はありません",
      },
    ],
    [
      "the same plist, stopped but loaded",
      {
        plist: SAME,
        launchd: STOPPED,
        calls: [PRINT],
        wrote: false,
        says: "変更はありません",
      },
    ],
    [
      "the same plist, not loaded",
      {
        plist: SAME,
        launchd: NOT_LOADED,
        calls: FRESH,
        wrote: true,
        says: "サービスを入れました",
      },
    ],
    [
      "a changed plist, not loaded",
      {
        plist: CHANGED,
        launchd: NOT_LOADED,
        calls: FRESH,
        wrote: true,
        says: "サービスを入れました",
      },
    ],
    [
      "a changed plist, running",
      {
        plist: CHANGED,
        launchd: RUNNING,
        calls: RELOAD,
        wrote: true,
        says: "サービスを入れ直しました",
      },
    ],
    [
      "a changed plist, stopped but loaded",
      {
        plist: CHANGED,
        launchd: STOPPED,
        calls: RELOAD,
        wrote: true,
        says: "サービスを入れ直しました",
      },
    ],
    [
      "a changed plist, unknown state",
      {
        plist: CHANGED,
        launchd: UNKNOWN,
        calls: RELOAD,
        wrote: true,
        says: "サービスを入れ直しました",
      },
    ],
    [
      "a bad plist, not loaded",
      {
        plist: async () => PLIST_BAD,
        launchd: NOT_LOADED,
        calls: FRESH,
        wrote: true,
        says: "サービスを入れました",
      },
    ],
    [
      "a bad plist, running",
      {
        plist: async () => PLIST_BAD,
        launchd: RUNNING,
        calls: RELOAD,
        wrote: true,
        says: "サービスを入れ直しました",
      },
    ],
  ];

  test.each(ROWS)("%s", async (_label, row) => {
    // 動いているかもしれないサービスは、自分のポートで答え、ポートを持っている。止まっているサービスの、ポートは空いている。
    const mayRun = row.launchd.loaded === true && row.launchd.running !== false;
    const run = runOperation("install", {
      texts: await row.plist(),
      launchd: row.launchd,
      server: mayRun ? FACTORY_IDLE : NONE,
      portHeld: mayRun,
    });
    await run.result;

    expect([
      run.launchd.calls,
      run.memory.log.some((entry) => entry.startsWith("write")),
      run.out.some((line) => line.includes(row.says)),
    ]).toEqual([row.calls, row.wrote, true]);
  });
});
