import { describe, expect, test } from "bun:test";

import { MAX_FAILING_MS, POLL_MS } from "@/cli/commands/wait";
import type { Io } from "@/cli/context";
import {
  cli,
  detail,
  factory,
  json,
  type Route,
  run,
  summary,
} from "@/cli/fakes.test-support";
import type { Factory, Run, WorkItemDetail } from "@/shared/api-types";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "ログインを直す",
  status: "running",
});

const RUNNING = run({ result: "running", finishedAt: null });

/** 待っている間に、サーバーが返す状態。読み直した回ごとに、1つずつ進む。 */
type State = {
  readonly status?: WorkItemDetail["status"];
  readonly runs?: readonly Run[];
  readonly attention?: Factory["attention"];
  readonly checkable?: Factory["checkablePullRequests"];
  /** 項目が消されたか。 */
  readonly deleted?: boolean;
  /** ファクトリーの状態を読めないか。 */
  readonly unreadable?: boolean;
  /** ファクトリーの状態を読むのに、かかる長さ(ミリ秒)。省けば、すぐに答える。 */
  readonly readMs?: number;
  /** サーバーにつながらないか。 */
  readonly down?: boolean;
};

const INPUT_NEEDED = {
  key: "input:0192ce07-3333-7000-8000-000000000001",
  kind: "input_needed",
  workItemId: ITEM.id,
  title: ITEM.title,
  workItemNumber: 16,
} as const satisfies Factory["attention"][number];

/**
 * 待つ間の状態を、読み直すたびに次へ進める偽のサーバーと、時計を作って、`afkctl wait` を動かす。
 *
 * `ref` が null なら、項目を指さずに動かす。
 * 最初の状態は、待ち始める前に読む。最後の状態の後は、最後の状態のままにする。
 */
async function wait(
  states: readonly State[],
  args: readonly string[] = [],
  ref: string | null = "16",
  io: Partial<Io> = {},
  /** 項目の一覧を読むのに、かかる長さ(ミリ秒)。 */
  listMs = 0,
) {
  let reads = 0;
  let time = 0;
  const sleeps: number[] = [];
  const current = () => states[Math.min(reads, states.length - 1)] ?? {};
  const routes: Record<string, Route> = {
    "GET /api/work-items": () => {
      time += listMs;
      return json({ items: [ITEM], doneCount: 0, doneCountByProduct: {} });
    },
    [`GET /api/work-items/${ITEM.id}`]: () =>
      current().deleted === true
        ? json({ error: "Not Found" }, 404)
        : json(
            detail({
              id: ITEM.id,
              number: 16,
              status: current().status ?? "running",
            }),
          ),
    [`GET /api/work-items/${ITEM.id}/runs`]: () =>
      current().deleted === true
        ? json({ error: "Not Found" }, 404)
        : json({ items: current().runs ?? [RUNNING] }),
    "GET /api/factory": () => {
      time += current().readMs ?? 0;
      if (current().down === true) throw new Error("Unable to connect");
      return current().unreadable === true
        ? json({ error: "Internal Server Error" }, 500)
        : json(
            factory({
              attention: current().attention ?? [],
              checkablePullRequests: current().checkable ?? [],
            }),
          );
    },
    "GET /api/work-items/done?limit=1000": () => {
      time += listMs;
      return json({ items: [], hasMore: false });
    },
  };
  const result = await cli(
    ["wait", ...(ref === null ? [] : [ref]), ...args],
    routes,
    {
      clock: { now: () => time, every: () => () => {} },
      sleep: async (ms) => {
        sleeps.push(ms);
        time += ms;
        reads += 1;
      },
      ...io,
    },
  );
  return { ...result, sleeps, endedAt: time };
}

describe("afkctl wait", () => {
  test("returns when the status of the item changes", async () => {
    const result = await wait([{}, {}, { status: "in_review" }]);

    expect([result.code, result.stdout]).toEqual([
      0,
      "#16 進行中 → 確認待ち\n",
    ]);
    expect(result.sleeps).toEqual([POLL_MS, POLL_MS]);
  });

  test("tells the change of an item that has no run", async () => {
    const result = await wait([
      { status: "todo", runs: [] },
      { status: "on_hold", runs: [] },
    ]);

    expect(result.stdout).toBe("#16 待機中 → 保留\n");
  });

  test("does not return when the pull request of the item can be checked", async () => {
    const checkable = {
      key: `checkable:run-1:${"a".repeat(40)}`,
      workItemId: ITEM.id,
      workItemNumber: 16,
      title: ITEM.title,
      prNumber: 7,
      repository: "acme/web",
      prUrl: "https://github.com/acme/web/pull/7",
    };
    const result = await wait(
      [
        { status: "in_review", runs: [run({ result: "succeeded" })] },
        {
          status: "in_review",
          runs: [run({ result: "succeeded" })],
          checkable: [checkable],
        },
      ],
      ["--timeout", "0.25"],
    );

    expect([result.code, result.stdout]).toEqual([3, ""]);
  });

  test("tells how the latest run ended", async () => {
    const result = await wait([
      { status: "in_review", runs: [RUNNING] },
      { status: "in_review", runs: [run({ result: "succeeded" })] },
    ]);

    expect(result.stdout).toBe(
      "#16 確認待ち · 1回目の実行が成功になりました\n",
    );
  });

  test("tells that a revision run started", async () => {
    const result = await wait([
      { status: "in_review", runs: [run()] },
      {
        status: "in_review",
        runs: [
          run({
            id: "0192ce07-1111-7000-8000-000000000002",
            attempt: 2,
            result: "running",
            originRunId: "0192ce07-1111-7000-8000-000000000001",
          }),
          run(),
        ],
      },
    ]);

    expect(result.stdout).toBe(
      "#16 確認待ち · 2回目の修正の実行が始まりました\n",
    );
  });

  test("tells a run that started and ended between two reads", async () => {
    const result = await wait([
      { status: "in_review", runs: [] },
      { status: "in_review", runs: [run({ result: "failed" })] },
    ]);

    expect(result.stdout).toBe(
      "#16 確認待ち · 1回目の実行が始まり、失敗になりました\n",
    );
  });

  test("tells that a paused run moves again", async () => {
    const result = await wait([
      { runs: [run({ result: "paused" })] },
      { runs: [RUNNING] },
    ]);

    expect(result.stdout).toBe("#16 進行中 · 1回目の実行が動き出しました\n");
  });

  test("tells the reason of a new turn of the person", async () => {
    const result = await wait([
      {},
      { status: "awaiting_input", attention: [INPUT_NEEDED] },
    ]);

    expect(result.stdout).toBe(
      "#16 進行中 → 入力待ち · 人の出番: 作業が止まり入力を待っています\n",
    );
  });

  test("does not count a turn of the person that was there before", async () => {
    const other = { ...INPUT_NEEDED, workItemId: "another", key: "other" };
    const result = await wait(
      [{ attention: [INPUT_NEEDED] }, { attention: [INPUT_NEEDED, other] }],
      ["--timeout", "1"],
    );

    expect(result.code).toBe(3);
  });

  test("counts a turn of the person that went away and came back", async () => {
    const result = await wait([
      { attention: [INPUT_NEEDED] },
      {},
      { attention: [INPUT_NEEDED] },
    ]);

    expect(result.stdout).toBe(
      "#16 進行中 · 人の出番: 作業が止まり入力を待っています\n",
    );
  });

  test("keeps waiting while the server cannot be read for a while", async () => {
    const result = await wait([
      {},
      { unreadable: true },
      { unreadable: true },
      { status: "in_review" },
    ]);

    expect([result.code, result.stdout]).toEqual([
      0,
      "#16 進行中 → 確認待ち\n",
    ]);
  });

  test("exits with 1 when the server cannot be read too many times in a row", async () => {
    const result = await wait([{}, { unreadable: true }]);

    expect(result.code).toBe(1);
    // 最初に失敗した読み直しから、上限の長さだけ、間隔ごとに読み直す。
    expect(result.sleeps).toHaveLength(MAX_FAILING_MS / POLL_MS + 1);
  });

  test("stops after the same time when every read of the server times out", async () => {
    const result = await wait([{}, { unreadable: true, readMs: 15_000 }]);

    expect(result.code).toBe(1);
    // 読み直しは、1回に20秒かかる。4回目の読み直しで、最初の失敗から1分を超える。
    expect(result.sleeps).toHaveLength(4);
  });

  test("exits with 1 for a number that is not in the list", async () => {
    const result = await wait([{}], [], "99");

    expect(result.code).toBe(1);
    expect(result.sleeps).toEqual([]);
  });

  test("exits with 3 when the time runs out", async () => {
    const result = await wait([{}], ["--timeout", "0.25"]);

    expect(result.code).toBe(3);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(
      "待つ上限に達しました。#16 は進行中のままです。",
    );
    // 15秒の上限を、間隔ごとに読み、最後の回まで使い切る。
    expect(result.sleeps).toEqual([POLL_MS, POLL_MS, POLL_MS]);
  });

  test("does not sleep past the limit", async () => {
    const result = await wait([{}], ["--timeout", "0.1"]);

    expect(result.sleeps).toEqual([POLL_MS, 1_000]);
  });

  test("counts the time to find the item in the limit", async () => {
    const result = await wait([{}], ["--timeout", "0.25"], "16", {}, 10_000);

    expect(result.code).toBe(3);
    // 一覧を読むのに10秒かかるので、15秒の上限のうち、残りは5秒である。
    expect(result.sleeps).toEqual([5_000]);
  });

  test("does not start a read before waiting once the time runs out", async () => {
    const result = await wait(
      [{}],
      ["--timeout", "0.25"],
      "0192ce07",
      {},
      15_000,
    );

    expect(result.code).toBe(3);
    expect(result.stderr).toContain(
      "待つ上限に達しました。待ち始める前に、項目を読み終えられませんでした。",
    );
    // ID の先頭は、終わった項目の一覧も読む。上限を過ぎた後の要求は、始めない。
    expect(result.calls.map((call) => call.path)).toEqual(["/api/work-items"]);
    expect(result.sleeps).toEqual([]);
  });

  test("does not read the item once the time runs out while finding it", async () => {
    const result = await wait([{}], ["--timeout", "0.25"], "16", {}, 15_000);

    expect(result.code).toBe(3);
    expect(result.calls.map((call) => call.path)).toEqual(["/api/work-items"]);
    expect(result.sleeps).toEqual([]);
  });

  test("returns within one read past the limit when the server is slow", async () => {
    // 終わった項目の一覧は、上限の1秒前に始まり、15秒かかる。
    const result = await wait(
      [{}],
      ["--timeout", "0.25"],
      "0192ce07",
      {},
      14_000,
    );

    expect(result.code).toBe(3);
    expect(result.endedAt).toBeLessThanOrEqual(15_000 + 15_000);
  });

  // 完全な ID は、一覧を読まずに1件を引くので、その要求も上限の門を通ることを確かめる。
  test("waits through the limit check for an item named by its full ID", async () => {
    const result = await wait([{}, { status: "in_review" }], [], ITEM.id);

    expect(result.stdout).toBe("#16 進行中 → 確認待ち\n");
  });

  test.each([
    ["the standard error is not a terminal", { errIsTty: false, env: {} }],
    ["CI is set", { errIsTty: true, env: { CI: "true" } }],
  ])("writes only the line of the change when %s", async (_, io) => {
    const result = await wait([{}, { status: "in_review" }], [], "16", {
      outIsTty: true,
      ...io,
    });

    expect(result.stdout).toBe("#16 進行中 → 確認待ち\n");
  });

  test("exits with 4 when the item is deleted while it waits", async () => {
    const result = await wait([{}, { deleted: true }]);

    expect(result.code).toBe(4);
    expect(result.stderr).toContain("待っている間に #16 が削除されました。");
  });

  test("exits with 1 when the item is not found", async () => {
    const result = await wait([{ deleted: true }]);

    expect(result.code).toBe(1);
    expect(result.sleeps).toEqual([]);
  });

  test.each(["0", "-1", "abc", "1441"])(
    "exits with 2 for --timeout %s",
    async (value) => {
      const result = await wait([{}], [`--timeout=${value}`]);

      expect(result.code).toBe(2);
      expect(result.stderr).toContain(
        "--timeout は 0 より大きく1日（1440分）以下の長さ",
      );
    },
  );

  test.each(["0s", "86401s", "1441m", "24.1h", "1d", "9 m", "m", "1h30m"])(
    "exits with 2 for --timeout %s",
    async (value) => {
      const result = await wait([{}], [`--timeout=${value}`]);

      expect(result.code).toBe(2);
    },
  );

  test.each([
    ["90s", 90_000],
    ["9m", 540_000],
    ["1.5h", 5_400_000],
    ["2", 120_000],
  ])("waits for the length of --timeout %s", async (value, ms) => {
    const result = await wait([{}], ["--timeout", value]);

    expect([result.code, result.endedAt]).toEqual([3, ms]);
  });

  test.each(["86400s", "1440m", "24h", "1440"])(
    "accepts --timeout %s, which is one day",
    async (value) => {
      const result = await wait(
        [{}, { status: "in_review" }],
        ["--timeout", value],
      );

      expect(result.code).toBe(0);
    },
  );

  test("exits with 5 when the server cannot be reached for too long", async () => {
    const result = await wait([{}, { down: true }]);

    expect(result.code).toBe(5);
  });
});

describe("afkctl wait without an item", () => {
  const CHECKABLE = {
    key: `checkable:0192ce07-1111-7000-8000-000000000168:${"a".repeat(40)}`,
    workItemId: "0192ce07-0000-7000-8000-000000000168",
    workItemNumber: 168,
    title: "要件と設計の\x1b[31m文書",
    prNumber: 512,
    repository: "acme/web",
    prUrl: "https://github.com/acme/web/pull/512",
  } as const satisfies Factory["checkablePullRequests"][number];
  const PAUSED = {
    key: "paused:0192ce07-1111-7000-8000-000000000009",
    kind: "decision_needed",
    reason: "design_review",
    workItemId: "0192ce07-0000-7000-8000-000000000020",
    title: "通知を\x1b[31m足す",
    workItemNumber: 20,
  } as const satisfies Factory["attention"][number];
  const BLOCKED = {
    key: "idle:gh_not_logged_in",
    kind: "start_blocked",
    reason: "gh_not_logged_in",
  } as const satisfies Factory["attention"][number];

  test("returns with a line for each turn of the person that was added", async () => {
    const result = await wait(
      [
        { attention: [INPUT_NEEDED] },
        { attention: [INPUT_NEEDED] },
        { attention: [INPUT_NEEDED, PAUSED, BLOCKED] },
      ],
      [],
      null,
    );

    expect(result.code).toBe(0);
    expect(result.stdout.split("\n")).toEqual([
      "#20 通知を[31m足す · 設計の確認を待っています",
      "gh にログインしてください · 自動進行が止まっています",
      "",
    ]);
    expect(result.stdout).not.toContain("#16");
    expect(result.sleeps).toEqual([POLL_MS, POLL_MS]);
  });

  // 確認待ちの項目の PR の CI とレビューが終わると、サーバーが確かめられる PR に挙げる。
  test("returns with a line when a pull request in review can be checked", async () => {
    const result = await wait([{}, {}, { checkable: [CHECKABLE] }], [], null);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      "#168 要件と設計の[31m文書 · PR #512 を確かめられます\n",
    );
    expect(result.sleeps).toEqual([POLL_MS, POLL_MS]);
  });

  // PR 後のレビューが動いている間に、サーバーが確かめられる PR に挙げないことは、`get-factory.small.test.ts` が確かめる。
  test("does not return while no pull request can be checked", async () => {
    const result = await wait([{}], ["--timeout", "0.25"], null);

    expect(result.code).toBe(3);
    expect(result.stdout).toBe("");
  });

  test("does not return for a pull request that could be checked when it was called", async () => {
    const result = await wait(
      [{ checkable: [CHECKABLE] }],
      ["--timeout", "0.25"],
      null,
    );

    expect(result.code).toBe(3);
    expect(result.stdout).toBe("");
  });

  test("returns for a pull request that could be checked again after a fix", async () => {
    const result = await wait(
      [{ checkable: [CHECKABLE] }, {}, { checkable: [CHECKABLE] }],
      [],
      null,
    );

    expect(result.stdout).toBe(
      "#168 要件と設計の[31m文書 · PR #512 を確かめられます\n",
    );
  });

  test("returns for a pull request whose head moved", async () => {
    const moved = {
      ...CHECKABLE,
      key: `checkable:0192ce07-1111-7000-8000-000000000168:${"b".repeat(40)}`,
    };
    const result = await wait(
      [{ checkable: [CHECKABLE] }, { checkable: [moved] }],
      [],
      null,
    );

    expect(result.stdout).toBe(
      "#168 要件と設計の[31m文書 · PR #512 を確かめられます\n",
    );
  });

  test("does not tell the number of a repeated failure", async () => {
    const failure = {
      key: "failures:0192ce07-1111-7000-8000-000000000003",
      kind: "repeated_failure",
      failureKind: "time_exceeded",
      stopped: false,
      workItemId: ITEM.id,
      title: ITEM.title,
      workItemNumber: 16,
    } as const satisfies Factory["attention"][number];
    const result = await wait([{}, { attention: [failure] }], [], null);

    expect(result.stdout).toBe(
      "直近2回の実行が同じ理由で失敗しました · 時間の上限に達しました\n",
    );
  });

  test("counts a turn of the person that went away and came back", async () => {
    const result = await wait(
      [{ attention: [INPUT_NEEDED] }, {}, { attention: [INPUT_NEEDED] }],
      [],
      null,
    );

    expect(result.stdout).toBe(
      "#16 ログインを直す · 作業が止まり入力を待っています\n",
    );
  });

  test("keeps waiting while the server cannot be read for a while", async () => {
    const result = await wait(
      [{}, { unreadable: true }, { attention: [INPUT_NEEDED] }],
      [],
      null,
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      "#16 ログインを直す · 作業が止まり入力を待っています\n",
    );
  });

  test("exits with 1 when the server cannot be read too many times in a row", async () => {
    const result = await wait([{}, { unreadable: true }], [], null);

    expect(result.code).toBe(1);
    expect(result.sleeps).toHaveLength(MAX_FAILING_MS / POLL_MS + 1);
  });

  test("exits with 3 when no turn of the person is added before the limit", async () => {
    const result = await wait(
      [{ attention: [INPUT_NEEDED] }],
      ["--timeout", "0.25"],
      null,
    );

    expect(result.code).toBe(3);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(
      "待つ上限に達しました。新しい人の出番は来ていません。",
    );
    expect(result.sleeps).toEqual([POLL_MS, POLL_MS, POLL_MS]);
  });

  test("exits with 2 for a wrong --timeout", async () => {
    const result = await wait([{}], ["--timeout", "0"], null);

    expect(result.code).toBe(2);
  });
});
