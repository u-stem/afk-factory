import { describe, expect, test } from "bun:test";

import { MAX_FAILING_MS, POLL_MS, RESTART_GRACE_MS } from "@/cli/commands/wait";
import { WAIT_EVENTS, type WaitEvent } from "@/cli/commands/wait-result";
import type { Io } from "@/cli/context";
import {
  cli,
  detail,
  factory,
  json,
  REQUEST_ANSWERS,
  type Route,
  run,
  summary,
} from "@/cli/fakes.test-support";
import { waitStopOf } from "@/server/domain/pull-request-wait";
import type {
  Factory,
  PullRequestWait,
  Run,
  StartBlocker,
  WorkItemDetail,
} from "@/shared/api-types";
import { pullRequestWaitText } from "@/shared/pull-request-wait-text";
import { START_BLOCKER_LABELS } from "@/shared/run-labels";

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
  /** タスクが消されたか。 */
  readonly deleted?: boolean;
  /** ファクトリーの状態を読めないか。 */
  readonly unreadable?: boolean;
  /** ファクトリーの状態を読むのに、かかる長さ(ミリ秒)。省けば、すぐに答える。 */
  readonly readMs?: number;
  /** サーバーにつながらないか。 */
  readonly down?: boolean;
  /** タスクのタイトル。省けば、待ち始めのもの。 */
  readonly title?: string;
  /** 動いているサーバーのコミット。省けば、待ち始めのもの。 */
  readonly commit?: string;
  /** PR のリポジトリと URL を返さない、古いサーバーか。 */
  readonly olderServer?: boolean;
  /** タスクの種別。省けば、機能。 */
  readonly kind?: WorkItemDetail["kind"];
  /** 着手できない理由。省けば、ない。 */
  readonly startBlocker?: StartBlocker;
  /** タスクの PR のレビュー。省けば、ない。 */
  readonly review?: WorkItemDetail["review"];
  /** 並んでいる修正依頼。省けば、ない。 */
  readonly changeRequest?: WorkItemDetail["changeRequest"];
  /** 確認待ちの PR が待っているもの。省けば、待つものがない。 */
  readonly pullRequestWait?: PullRequestWait;
  /** 待ちの理由の欄を返さない、古いサーバーか。 */
  readonly withoutWait?: boolean;
  /** 確かめられる PR の欄を返さない、もっと古いサーバーか。 */
  readonly withoutCheckable?: boolean;
};

const INPUT_NEEDED = {
  key: "input:0192ce07-3333-7000-8000-000000000001",
  kind: "input_needed",
  workItemId: ITEM.id,
  title: ITEM.title,
  workItemNumber: 16,
} as const satisfies Factory["attention"][number];

// 人が手を付けなくても解けうるので、`--for` で待ち続ける、着手できない理由。
const WAITED_BLOCKERS: ReadonlySet<StartBlocker> = new Set([
  "scheduled",
  "setup_in_progress",
  "extension_unavailable",
  "predecessor_unmerged",
  "ci_running",
  "repository_unsynced",
  "repository_busy",
  "pull_request_busy",
  "docker_busy",
]);

/**
 * 待つ間の状態を、読み直すたびに次へ進める偽のサーバーと、時計を作って、`afktory wait` を動かす。
 *
 * `ref` が null なら、タスクを指さずに動かす。
 * 最初の状態は、待ち始める前に読む。最後の状態の後は、最後の状態のままにする。
 */
async function wait(
  states: readonly State[],
  args: readonly string[] = [],
  ref: string | null = "16",
  io: Partial<Io> = {},
  /** タスクの一覧を読むのに、かかる長さ(ミリ秒)。 */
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
        : json({
            ...detail({
              id: ITEM.id,
              number: 16,
              status: current().status ?? "running",
              title: current().title ?? ITEM.title,
              kind: current().kind ?? "feature",
              startBlocker: current().startBlocker ?? null,
              review: current().review ?? null,
              changeRequest: current().changeRequest ?? null,
              pullRequestWait: current().pullRequestWait ?? null,
            }),
            ...(current().withoutWait === true
              ? { pullRequestWait: undefined }
              : {}),
          }),
    [`GET /api/work-items/${ITEM.id}/runs`]: () =>
      current().deleted === true
        ? json({ error: "Not Found" }, 404)
        : json({ items: current().runs ?? [RUNNING] }),
    "GET /api/factory": () => {
      time += current().readMs ?? 0;
      if (current().down === true) throw new Error("Unable to connect");
      if (current().unreadable === true) {
        return json({ error: "Internal Server Error" }, 500);
      }
      const commit = current().commit;
      const body = factory({
        attention: current().attention ?? [],
        checkablePullRequests: current().checkable ?? [],
        ...(commit === undefined ? {} : { version: { commit, tag: null } }),
      });
      if (current().withoutCheckable === true) {
        return json({ ...body, checkablePullRequests: undefined });
      }
      return json(
        current().olderServer === true
          ? {
              ...body,
              checkablePullRequests: body.checkablePullRequests.map(
                ({ key, workItemId, workItemNumber, title, prNumber }) => ({
                  key,
                  workItemId,
                  workItemNumber,
                  title,
                  prNumber,
                }),
              ),
            }
          : body,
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

describe("afktory wait", () => {
  test("returns when the status of the item changes", async () => {
    const result = await wait([{}, {}, { status: "in_review" }]);

    expect([result.code, result.stdout]).toEqual([
      0,
      "AFK-16 進行中 → 確認待ち\n",
    ]);
    expect(result.sleeps).toEqual([POLL_MS, POLL_MS]);
  });

  test("works with a server that does not tell the pull requests to check", async () => {
    const result = await wait([
      { withoutCheckable: true },
      { withoutCheckable: true, status: "in_review" },
    ]);

    expect([result.code, result.stdout]).toEqual([
      0,
      "AFK-16 進行中 → 確認待ち\n",
    ]);
  });

  test("tells the change of an item that has no run", async () => {
    const result = await wait([
      { status: "todo", runs: [] },
      { status: "on_hold", runs: [] },
    ]);

    expect(result.stdout).toBe("AFK-16 着手待ち → 保留\n");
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
      "AFK-16 確認待ち · 1回目の実行が成功になりました\n",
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
      "AFK-16 確認待ち · 2回目の修正の実行が始まりました\n",
    );
  });

  test("tells a run that started and ended between two reads", async () => {
    const result = await wait([
      { status: "in_review", runs: [] },
      { status: "in_review", runs: [run({ result: "failed" })] },
    ]);

    expect(result.stdout).toBe(
      "AFK-16 確認待ち · 1回目の実行が始まり、失敗になりました\n",
    );
  });

  test("tells that a paused run moves again", async () => {
    const result = await wait([
      { runs: [run({ result: "paused" })] },
      { runs: [RUNNING] },
    ]);

    expect(result.stdout).toBe("AFK-16 進行中 · 1回目の実行が動き出しました\n");
  });

  test("calls a design that waits for the person the same as the screen does", async () => {
    const result = await wait([
      {},
      {
        status: "paused",
        runs: [run({ result: "paused", pauseReason: "design_review" })],
      },
    ]);

    expect(result.stdout).toStartWith("AFK-16 進行中 → 確認待ち");
  });

  test("tells the reason of a new turn of the person", async () => {
    const result = await wait([
      {},
      { status: "awaiting_input", attention: [INPUT_NEEDED] },
    ]);

    expect(result.stdout).toBe(
      "AFK-16 進行中 → 入力待ち · 対応が必要: 作業が止まり入力を待っています\n",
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
      "AFK-16 進行中 · 対応が必要: 作業が止まり入力を待っています\n",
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
      "AFK-16 進行中 → 確認待ち\n",
    ]);
  });

  test("exits with 1 when the server cannot be read too many times in a row", async () => {
    const result = await wait([{}, { unreadable: true }]);

    expect(result.code).toBe(1);
    // 最初に失敗した読み直しから、上限の長さだけ、間隔ごとに読み直す。
    expect(result.sleeps).toHaveLength(MAX_FAILING_MS / POLL_MS + 1);
  });

  test("counts the failing time anew after a read that succeeded", async () => {
    const result = await wait([
      {},
      { unreadable: true },
      { readMs: MAX_FAILING_MS },
      { unreadable: true },
      { status: "in_review" },
    ]);

    expect([result.code, result.stdout]).toEqual([
      0,
      "AFK-16 進行中 → 確認待ち\n",
    ]);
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
      "待つ上限に達しました。AFK-16 は進行中のままです。",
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
      "待つ上限に達しました。待ち始める前に、タスクを読み終えられませんでした。",
    );
    // ID の先頭は、終わったタスクの一覧も読む。上限を過ぎた後の要求は、始めない。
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
    // 終わったタスクの一覧は、上限の1秒前に始まり、15秒かかる。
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

    expect(result.stdout).toBe("AFK-16 進行中 → 確認待ち\n");
  });

  test.each([
    ["the standard error is not a terminal", { errIsTty: false, env: {} }],
    ["CI is set", { errIsTty: true, env: { CI: "true" } }],
  ])("writes only the line of the change when %s", async (_, io) => {
    const result = await wait([{}, { status: "in_review" }], [], "16", {
      outIsTty: true,
      ...io,
    });

    expect(result.stdout).toBe("AFK-16 進行中 → 確認待ち\n");
  });

  test("exits with 4 when the item is deleted while it waits", async () => {
    const result = await wait([{}, { deleted: true }]);

    expect(result.code).toBe(4);
    expect(result.stderr).toContain("待っている間に AFK-16 が削除されました。");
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

  test.each([
    "0s",
    "86401s",
    "1441m",
    "24.1h",
    "1d",
    "9 m",
    "m",
    "1h30m",
    "1e3",
    " 9",
    "9 ",
    ".",
    "5.",
  ])("exits with 2 for --timeout %s", async (value) => {
    const result = await wait([{}], [`--timeout=${value}`]);

    expect(result.code).toBe(2);
  });

  test.each([
    ["90s", 90_000],
    ["9m", 540_000],
    ["1.5h", 5_400_000],
    ["2", 120_000],
    [".5", 30_000],
    [".5h", 1_800_000],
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

describe("afktory wait without an item", () => {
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
      "AFK-20 通知を[31m足す · 設計の確認を待っています",
      "gh にログインしてください · 自動進行が止まっています",
      "",
    ]);
    expect(result.stdout).not.toContain("AFK-16");
    expect(result.sleeps).toEqual([POLL_MS, POLL_MS]);
  });

  // 確認待ちのタスクの PR の CI とレビューが終わると、サーバーが確かめられる PR に挙げる。
  test("returns with a line when a pull request in review can be checked", async () => {
    const result = await wait([{}, {}, { checkable: [CHECKABLE] }], [], null);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      "AFK-168 要件と設計の[31m文書 · PR #512 を確認できます\n",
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
      "AFK-168 要件と設計の[31m文書 · PR #512 を確認できます\n",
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
      "AFK-168 要件と設計の[31m文書 · PR #512 を確認できます\n",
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
      "AFK-16 ログインを直す · 作業が止まり入力を待っています\n",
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
      "AFK-16 ログインを直す · 作業が止まり入力を待っています\n",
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
      "待つ上限に達しました。新しく対応が必要になったものはありません。",
    );
    expect(result.sleeps).toEqual([POLL_MS, POLL_MS, POLL_MS]);
  });

  test("exits with 2 for a wrong --timeout", async () => {
    const result = await wait([{}], ["--timeout", "0"], null);

    expect(result.code).toBe(2);
  });
});

describe("afktory wait --for checkable", () => {
  const FOR = ["--for", "checkable"];
  const PR = {
    prNumber: 7,
    prUrl: "https://github.com/acme/web/pull/7",
  };
  const CHECKABLE = {
    key: `checkable:run-1:${"a".repeat(40)}`,
    workItemId: ITEM.id,
    workItemNumber: 16,
    title: ITEM.title,
    repository: "acme/web",
    ...PR,
  } as const satisfies Factory["checkablePullRequests"][number];
  const IN_REVIEW: State = { status: "in_review", runs: [run(PR)] };
  const REVIEW = {
    id: "0192ce07-0000-7000-8000-000000000017",
    number: 17,
    status: "awaiting_input",
    findingCount: null,
    rereviewPending: false,
    findingFixWait: null,
  } as const satisfies WorkItemDetail["review"];
  const ofReview = {
    workItemId: REVIEW.id,
    title: "PR #7 のレビュー",
    workItemNumber: 17,
  };
  const LINE = "AFK-16 ログインを直す · PR #7 を確認できます\n";
  const STALLED = "待っても PR を確認できるようになりません";
  const REPORTED = {
    ...ofReview,
    key: "review_reported:run-9",
    kind: "review_reported",
  } as const satisfies Factory["attention"][number];
  // 中身が1件の、並んでいる修正依頼。
  const requestOf = (
    kind: "auto_conflict" | "review_finding",
    wait: NonNullable<WorkItemDetail["changeRequest"]>["wait"],
  ): WorkItemDetail["changeRequest"] => ({
    entries: [
      {
        id: "e-1",
        kind,
        github: null,
        finding: null,
        body: "名前を直す",
        reply: null,
      },
    ],
    requestedAt: "2026-12-07T03:00:00.000Z",
    willStart: false,
    wait,
    ...REQUEST_ANSWERS,
  });
  const LABEL_GONE = { cause: "finding_label_gone", actor: "person" } as const;
  const HELD_REQUEST: State = {
    review: { ...REVIEW, status: "reported" },
    attention: [REPORTED],
    changeRequest: requestOf("review_finding", LABEL_GONE),
  };
  const HANDED_OFF: State = {
    ...IN_REVIEW,
    ...HELD_REQUEST,
    pullRequestWait: { reason: "change_request_blocked", ...LABEL_GONE },
  };
  const ANSWER_NEEDED = {
    reason: "review_awaiting_input",
    cause: "answer_needed",
    actor: "person",
  } as const satisfies PullRequestWait;
  const CONFLICT = {
    ...INPUT_NEEDED,
    key: "pull_request_conflicting:run-1",
    kind: "pull_request_conflicting",
  } as const satisfies Factory["attention"][number];

  test("returns at once when the pull request can be checked already", async () => {
    const result = await wait([{ ...IN_REVIEW, checkable: [CHECKABLE] }], FOR);

    expect([result.code, result.stdout, result.sleeps]).toEqual([0, LINE, []]);
  });

  test("does not return for runs that start and end on the way", async () => {
    const fix = { ...PR, id: "run-2", attempt: 2, originRunId: run().id };
    const result = await wait(
      [
        {},
        IN_REVIEW,
        { runs: [run({ ...fix, result: "running" }), run(PR)] },
        { status: "in_review", runs: [run(fix), run(PR)] },
        { ...IN_REVIEW, checkable: [CHECKABLE] },
      ],
      FOR,
    );

    expect([result.code, result.stdout]).toEqual([0, LINE]);
    expect(result.sleeps).toHaveLength(4);
  });

  test("keeps waiting for the pull request of another item", async () => {
    const other = { ...CHECKABLE, workItemId: "another" };
    const result = await wait(
      [{ ...IN_REVIEW, checkable: [other] }],
      [...FOR, "--timeout", "15s"],
    );

    expect(result.code).toBe(3);
    expect(result.stderr).toContain(
      "待つ上限に達しました。AFK-16 の PR は、まだ確認できません（確認待ち）。",
    );
  });

  test("tells the pull request and the turns of the person that remain", async () => {
    const result = await wait(
      [{ ...IN_REVIEW, checkable: [CHECKABLE], attention: [CONFLICT] }],
      [...FOR, "--json"],
    );

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      event: "pull_request_checkable",
      item: { number: 16 },
      pullRequest: { number: 7, repository: "acme/web", url: PR.prUrl },
      others: [{ event: "attention_added", attention: CONFLICT }],
    });
  });

  test.each<[string, State]>([
    ["タスクが失敗しました", { status: "failed" }],
    ["タスクが中止されました", { status: "canceled" }],
    [
      "PR が閉じられました",
      {
        status: "canceled",
        runs: [
          run({ ...PR, id: "run-2", originRunId: run().id }),
          run({ ...PR, prClosed: true }),
        ],
      },
    ],
    ["タスクが完了しました", { status: "done" }],
    // マージの前に読んだ、確かめられる PR が残っていても、マージされたことを伝える。
    [
      "PR がマージされました",
      { status: "merge_checking", checkable: [CHECKABLE] },
    ],
    ["タスクが保留になっています", { status: "on_hold" }],
    [
      "人が一時停止にしました",
      {
        status: "paused",
        runs: [run({ result: "paused", pauseReason: "user" })],
      },
    ],
    [
      "初期設定の PR は、確認できるかを判定しません",
      { status: "in_review", kind: "setup" },
    ],
    [
      "サブタスクに分けたので、このタスクは PR を作りません",
      { status: "awaiting_children" },
    ],
    [
      "修正依頼: レビューのラベルが今も付いているか確認できないためまだ始めません",
      HANDED_OFF,
    ],
    [
      "この種別のタスクは PR を作りません · 対応が必要: ",
      {
        status: "reported",
        kind: "investigation",
        attention: [
          {
            ...INPUT_NEEDED,
            key: "investigation_reported:run-1",
            kind: "investigation_reported",
          },
        ],
      },
    ],
    // 再開か続きを頼んであっても、リポジトリを使えなければ、始まらない。
    [
      START_BLOCKER_LABELS.archived,
      {
        status: "paused",
        startBlocker: "archived",
        runs: [
          run({ result: "paused", pauseReason: "user", resumeRequested: true }),
        ],
      },
    ],
    [
      START_BLOCKER_LABELS.no_push,
      { status: "awaiting_input", startBlocker: "no_push" },
    ],
    // 指摘の修正などを待つ間、サーバーは、レビューのタスクを人の出番から外す。
    [
      "この種別のタスクは PR を作りません",
      { status: "reported", kind: "review" },
    ],
  ])("exits with 6 at once and tells %s", async (reason, state) => {
    // 返らなくなったときに、テストが終わらずに止まらないよう、上限を付ける。
    const result = await wait([state], [...FOR, "--timeout", "15s"]);

    expect([result.code, result.stdout, result.sleeps]).toEqual([6, "", []]);
    expect(result.stderr).toContain(`${STALLED} · ${reason}`);
  });

  // 人が解くまで解けない理由だけで返る。値ごとの期待は、実装の表から写さず、ここに書く。
  const BLOCKER_EXITS = {
    no_product: 6,
    no_repository: 6,
    repository_not_chosen: 6,
    scheduled: 3,
    missing_config: 6,
    invalid_config: 6,
    config_present: 6,
    setup_in_progress: 3,
    extension_denied: 6,
    extension_unavailable: 3,
    extension_invalid: 6,
    investigation_backlog: 6,
    predecessor_unmerged: 3,
    ci_running: 3,
    repository_unsynced: 3,
    repository_busy: 3,
    pull_request_busy: 3,
    docker_busy: 3,
    docker_not_ready: 6,
    docker_login_missing: 6,
    docker_github_login: 6,
    not_found: 6,
    owner_outside: 6,
    no_push: 6,
    archived: 6,
  } as const satisfies Record<StartBlocker, 3 | 6>;

  const isBlocker = (key: string): key is StartBlocker => key in BLOCKER_EXITS;

  test.each(Object.keys(BLOCKER_EXITS).filter(isBlocker))(
    "decides whether to wait for an item blocked by %s",
    async (startBlocker) => {
      const result = await wait(
        [{ status: "todo", runs: [], startBlocker }],
        [...FOR, "--timeout", "15s"],
      );

      const code = BLOCKER_EXITS[startBlocker];
      const text = `${STALLED} · ${START_BLOCKER_LABELS[startBlocker]}`;
      expect(result.code).toBe(code);
      expect(result.stderr.includes(text)).toBe(code === 6);
    },
  );

  type Cause = NonNullable<PullRequestWait["cause"]>;

  // レビューか修正依頼を止めているものごとの、確認待ちの PR の終了コード。着手できない理由は、確認待ちでないタスクと同じにする。
  const CAUSE_EXITS = {
    ...BLOCKER_EXITS,
    repository_unavailable: 6,
    finding_off: 6,
    finding_review_off: 6,
    finding_label_gone: 6,
    finding_label_unverified: 3,
    auto_run_off: 6,
    review_undecided: 3,
    usage_limited: 3,
    usage_threshold: 3,
    paused_by_person: 6,
    resume_needed: 6,
    answer_needed: 6,
    held: 3,
    update_pending: 3,
  } as const satisfies Record<Cause, 3 | 6>;

  const isCause = (key: string): key is Cause => key in CAUSE_EXITS;

  // 動く側は、サーバーの表から読む。着手できない理由の表(`NEEDS_PERSON`)が、サーバーの表と食い違えば、ここか上のテストが落ちる。
  test.each(
    (["review_blocked", "change_request_blocked"] as const).flatMap((reason) =>
      Object.keys(CAUSE_EXITS)
        .filter(isCause)
        .map((cause) => [reason, cause] as const),
    ),
  )(
    "decides by the side that the server names for a pull request in review: %s, %s",
    async (reason, cause) => {
      const stop = waitStopOf([cause]);
      if (stop === null) throw new Error("no side for the cause");
      const pullRequestWait = { reason, ...stop };
      const result = await wait(
        [{ ...IN_REVIEW, pullRequestWait }],
        [...FOR, "--timeout", "15s"],
      );

      const code = CAUSE_EXITS[cause];
      const text = `${STALLED} · ${pullRequestWaitText(pullRequestWait)}`;
      expect(result.code).toBe(code);
      expect(result.stderr.includes(text)).toBe(code === 6);
    },
  );

  test("does not return for a blocked item without --for", async () => {
    const result = await wait(
      [{ status: "todo", runs: [], startBlocker: "no_product" }],
      ["--timeout", "15s"],
    );

    expect(result.code).toBe(3);
  });

  test("tells the turn of the review whose findings cannot be fixed", async () => {
    const result = await wait([HANDED_OFF], [...FOR, "--json"]);

    expect(JSON.parse(result.stdout).attention).toEqual(REPORTED);
  });

  // 頼む操作で、人が頼んだ依頼に替えられる衝突の解消は、止まっている依頼に数えない。
  test("leaves out the turn of the review when a resolution of the factory does not start", async () => {
    const stop = { cause: "repository_unavailable", actor: "person" } as const;
    const result = await wait(
      [
        {
          ...HANDED_OFF,
          changeRequest: requestOf("auto_conflict", stop),
          pullRequestWait: { reason: "change_request_blocked", ...stop },
        },
      ],
      [...FOR, "--json"],
    );

    expect([result.code, JSON.parse(result.stdout)]).toMatchObject([
      6,
      { event: "stalled", attention: null, others: [] },
    ]);
  });

  // 作業を止めない出番もあるので、進まないとは言わない。
  test.each<[string, State]>([
    [
      "対応が必要: 作業が止まり入力を待っています",
      { status: "awaiting_input", attention: [INPUT_NEEDED] },
    ],
    [
      "対応が必要: AFK-17 PR #7 のレビュー · 作業が止まり入力を待っています",
      {
        review: REVIEW,
        attention: [{ ...INPUT_NEEDED, ...ofReview }],
      },
    ],
    [
      "対応が必要: AFK-17 PR #7 のレビュー · 設計の確認を待っています",
      {
        review: { ...REVIEW, status: "paused" },
        attention: [
          {
            ...ofReview,
            key: "paused:run-9",
            kind: "decision_needed",
            reason: "design_review",
          },
        ],
      },
    ],
    [
      "対応が必要: ",
      {
        attention: [
          {
            ...INPUT_NEEDED,
            key: "issue_changed:16",
            kind: "issue_changed",
            bodyEdited: true,
            newComments: 0,
          },
        ],
      },
    ],
  ])("exits with 6 at once for %s%j", async (reason, state) => {
    const result = await wait([state], [...FOR, "--timeout", "15s"]);

    expect([result.code, result.sleeps]).toEqual([6, []]);
    expect(result.stderr).toContain(
      `対応が必要なので、待つのを終了しました · ${reason}`,
    );
    expect(result.stderr).not.toContain(STALLED);
  });

  test("exits with 6 when a turn of the person comes while it waits", async () => {
    const result = await wait(
      [
        IN_REVIEW,
        {
          ...IN_REVIEW,
          review: REVIEW,
          pullRequestWait: ANSWER_NEEDED,
          attention: [CONFLICT, { ...INPUT_NEEDED, ...ofReview }],
        },
      ],
      [...FOR, "--json"],
    );

    expect([result.code, JSON.parse(result.stdout)]).toMatchObject([
      6,
      {
        event: "stalled",
        from: "in_review",
        to: "in_review",
        attention: CONFLICT,
        pullRequest: { number: 7, repository: "acme/web", url: PR.prUrl },
        others: [{ event: "attention_added", item: { number: 17 } }],
      },
    ]);
  });

  test("tells the reason and the turns of the person in one line for a pull request in review", async () => {
    const result = await wait(
      [
        {
          ...IN_REVIEW,
          review: REVIEW,
          pullRequestWait: ANSWER_NEEDED,
          attention: [CONFLICT],
        },
      ],
      FOR,
    );

    expect(result.stderr).toContain(
      `AFK-16 確認待ち · ${STALLED} · PR のレビュー: 質問への答えを待っています · 対応が必要: PR が既定のブランチと衝突しています`,
    );
  });

  test.each(["reply_held", "change_request_answered"] as const)(
    "waits past the turn of %s until the pull request in review can be checked",
    async (kind) => {
      const attention = [{ ...INPUT_NEEDED, key: kind, kind }];
      const result = await wait(
        [
          { ...IN_REVIEW, attention },
          { ...IN_REVIEW, attention, checkable: [CHECKABLE] },
        ],
        [...FOR, "--json"],
      );

      expect([result.code, JSON.parse(result.stdout)]).toMatchObject([
        0,
        {
          event: "pull_request_checkable",
          others: [{ event: "attention_added", attention: attention[0] }],
        },
      ]);
    },
  );

  // 続けて読む2つの応答の間で、待ちが始まることがある。
  test("keeps waiting while the pull request waits, even when it is listed", async () => {
    const result = await wait(
      [
        {
          ...IN_REVIEW,
          checkable: [CHECKABLE],
          pullRequestWait: {
            reason: "review_queued",
            cause: null,
            actor: "factory",
          },
        },
      ],
      [...FOR, "--timeout", "15s"],
    );

    expect(result.code).toBe(3);
  });

  describe("with a server that does not tell what the pull request waits for", () => {
    test("returns when the pull request can be checked", async () => {
      const older = { ...IN_REVIEW, withoutWait: true };
      const result = await wait(
        [older, { ...older, checkable: [CHECKABLE] }],
        FOR,
      );

      expect([result.code, result.stdout]).toEqual([0, LINE]);
    });

    test.each<[string, State]>([
      ["a turn of the person", { attention: [CONFLICT] }],
      ["the pull requests to check are not told", { withoutCheckable: true }],
    ])("keeps waiting with %s", async (_, state) => {
      const result = await wait(
        [{ ...IN_REVIEW, withoutWait: true, ...state }],
        [...FOR, "--timeout", "15s"],
      );

      expect(result.code).toBe(3);
    });
  });

  test.each<[string, State]>([
    ["an item that has not started", { status: "todo", runs: [] }],
    [
      "the end of the CI of a pull request in review",
      { ...IN_REVIEW, attention: [CONFLICT] },
    ],
    // 修正の実行が動く間は、依頼は並んでいない。レビューの結果の確認の出番が残っていても、返らない。
    [
      "a review reported while a fix runs",
      {
        review: { ...REVIEW, status: "reported" },
        attention: [REPORTED],
      },
    ],
    [
      "a pause that the factory resumes",
      {
        status: "paused",
        runs: [run({ result: "paused", pauseReason: "usage_limit" })],
      },
    ],
    [
      "a pause that the person asked to resume",
      {
        status: "paused",
        runs: [
          run({ result: "paused", pauseReason: "user", resumeRequested: true }),
        ],
      },
    ],
    [
      "a repeated failure that remains after a retry",
      {
        attention: [
          {
            ...INPUT_NEEDED,
            key: "failures:run-1",
            kind: "repeated_failure",
            failureKind: "time_exceeded",
            stopped: false,
          },
        ],
      },
    ],
    // 指摘を渡すかをファクトリーが決めるまでの間も、結果の確認の出番が出る。
    [
      "a review whose findings may be handed off",
      {
        ...IN_REVIEW,
        review: { ...REVIEW, status: "reported" },
        attention: [REPORTED],
      },
    ],
  ])("keeps waiting through %s", async (_, state) => {
    const result = await wait([state], [...FOR, "--timeout", "15s"]);

    expect(result.code).toBe(3);
  });

  test("exits with 4 when the item is deleted while it waits", async () => {
    const result = await wait([{}, { deleted: true }], FOR);

    expect(result.code).toBe(4);
  });

  test("exits with 5 when the server cannot be reached for too long", async () => {
    const result = await wait([{}, { down: true }], FOR);

    expect(result.code).toBe(5);
  });

  test.each<[string, readonly string[], string | null, string]>([
    ["without an item", FOR, null, "--for は、タスクを指して使います。"],
    [
      "for an unknown condition",
      ["--for", "merged"],
      "16",
      "--for の条件を読めません: merged",
    ],
  ])("exits with 2 %s", async (_, args, ref, message) => {
    const result = await wait([{}], args, ref);

    expect([result.code, result.calls]).toEqual([2, []]);
    expect(result.stderr).toContain(message);
  });
});

describe("afktory wait --for pull-request", () => {
  const FOR = ["--for", "pull-request"];
  // 返らなくなったときに、テストが終わらずに止まらないよう、上限を付ける。
  const LIMITED = [...FOR, "--timeout", "15s"];
  const PR = {
    prNumber: 7,
    prUrl: "https://github.com/acme/web/pull/7",
  };
  const FIX = { ...PR, id: "run-2", attempt: 2, originRunId: run().id };
  const CLOSED = run({ ...PR, prClosed: true });
  const NEXT = { id: "run-3", attempt: 2 };
  const LINE = `AFK-16 ログインを直す · PR #7 ができました · ${PR.prUrl}\n`;
  const STALLED = "待っても PR はできません";
  const DECISION = {
    key: "paused:run-1",
    kind: "decision_needed",
    workItemId: ITEM.id,
    title: ITEM.title,
    workItemNumber: 16,
  } as const;

  test("returns only when the pull request is created", async () => {
    const result = await wait(
      [
        { status: "todo", runs: [] },
        { runs: [RUNNING] },
        {
          status: "paused",
          runs: [run({ result: "paused", pauseReason: "usage_limit" })],
        },
        { runs: [RUNNING] },
        { status: "in_review", runs: [run(PR)] },
      ],
      // 5秒を4回待つので、`LIMITED` では足りない。
      [...FOR, "--timeout", "30s"],
    );

    expect([result.code, result.stdout]).toEqual([0, LINE]);
    expect(result.sleeps).toHaveLength(4);
  });

  test.each<[string, State]>([
    ["is in review", { status: "in_review", runs: [run(PR)] }],
    [
      "sets up a repository",
      { status: "in_review", kind: "setup", runs: [run(PR)] },
    ],
    ["is being fixed", { runs: [run({ ...FIX, result: "running" }), run(PR)] }],
    [
      "is being fixed and was paused by the person",
      {
        status: "paused",
        runs: [run({ ...FIX, result: "paused", pauseReason: "user" }), run(PR)],
      },
    ],
    ["was merged", { status: "merge_checking", runs: [run(PR)] }],
    ["is done after the merge", { status: "done", runs: [run(PR)] }],
    [
      "has the number of a closed one in another repository",
      {
        status: "in_review",
        runs: [run({ ...PR, ...NEXT }), { ...CLOSED, repository: "acme/old" }],
      },
    ],
  ])(
    "returns at once when the pull request of the item %s",
    async (_, state) => {
      const result = await wait([state], LIMITED);

      expect([result.code, result.stdout, result.sleeps]).toEqual([
        0,
        LINE,
        [],
      ]);
    },
  );

  test("leaves out the URL that is not known", async () => {
    const result = await wait(
      [{ status: "in_review", runs: [run({ ...PR, prUrl: null })] }],
      LIMITED,
    );

    expect(result.stdout).toBe("AFK-16 ログインを直す · PR #7 ができました\n");
  });

  test("tells the turns of the person that remain", async () => {
    const conflict = {
      ...INPUT_NEEDED,
      key: "pull_request_conflicting:run-1",
      kind: "pull_request_conflicting",
    } as const;
    const repeated = {
      ...INPUT_NEEDED,
      key: "failures:run-1",
      kind: "repeated_failure",
      failureKind: "time_exceeded",
      stopped: false,
    } as const;
    const result = await wait(
      [
        {
          status: "in_review",
          runs: [run(PR)],
          attention: [repeated, conflict],
        },
      ],
      [...LIMITED, "--json"],
    );

    const body = JSON.parse(result.stdout);
    expect([result.code, body.event]).toEqual([0, "pull_request_created"]);
    expect(body.message).toBe(
      `${LINE}AFK-16 ログインを直す · PR が既定のブランチと衝突しています`,
    );
    expect(body.others).toMatchObject([
      { event: "attention_added", attention: conflict },
    ]);
  });

  test("does not take the closed pull request for the one of the retry", async () => {
    const result = await wait(
      [
        { status: "todo", runs: [CLOSED] },
        { runs: [CLOSED] },
        { runs: [run({ ...NEXT, result: "running" }), CLOSED] },
        {
          status: "in_review",
          runs: [run({ ...PR, ...NEXT }), CLOSED],
        },
      ],
      LIMITED,
    );

    expect([result.code, result.stdout]).toEqual([0, LINE]);
    expect(result.sleeps).toHaveLength(3);
  });

  // タスクと実行は並べて読むので、やり直しの前の、閉じた印のない実行が見えることがある。
  test.each<[string, State, number]>([
    ["todo", { status: "todo" }, 3],
    ["on hold", { status: "on_hold" }, 6],
    ["canceled", { status: "canceled" }, 6],
  ])(
    "does not take the pull request of an earlier run of an item that is %s",
    async (_, state, code) => {
      const result = await wait([{ ...state, runs: [run(PR)] }], LIMITED);

      expect(result.code).toBe(code);
    },
  );

  test("tells that the pull request was closed", async () => {
    const result = await wait(
      [{ status: "canceled", runs: [run(FIX), CLOSED] }],
      LIMITED,
    );

    expect(result.code).toBe(6);
    expect(result.stderr).toContain(`${STALLED} · PR が閉じられました`);
  });

  test.each(["feature", "setup"] as const)(
    "reads again when the runs of a %s in review are not up to date",
    async (kind) => {
      const result = await wait(
        [
          { status: "in_review", kind, runs: [RUNNING] },
          { status: "in_review", kind, runs: [run(PR)] },
        ],
        LIMITED,
      );

      expect([result.code, result.stdout]).toEqual([0, LINE]);
      expect(result.sleeps).toHaveLength(1);
    },
  );

  // PR ができる前は、返る場面も、理由の文も、`checkable` と同じである。違うのは、理由の前置きだけである。
  test.each<[string, State, 3 | 6]>([
    ...Object.keys(START_BLOCKER_LABELS)
      .filter((key): key is StartBlocker => key in START_BLOCKER_LABELS)
      .map((startBlocker): [string, State, 3 | 6] => [
        `blocked by ${startBlocker}`,
        { status: "todo", runs: [], startBlocker },
        WAITED_BLOCKERS.has(startBlocker) ? 3 : 6,
      ]),
    [
      "waiting for the approval of the requirements",
      {
        status: "paused",
        attention: [{ ...DECISION, reason: "requirements_review" }],
      },
      6,
    ],
    [
      "waiting for the approval of the design",
      {
        status: "paused",
        attention: [{ ...DECISION, reason: "design_review" }],
      },
      6,
    ],
    [
      "waiting for an input",
      { status: "awaiting_input", attention: [INPUT_NEEDED] },
      6,
    ],
    [
      "paused by the person",
      {
        status: "paused",
        runs: [run({ result: "paused", pauseReason: "user" })],
      },
      6,
    ],
    ["failed", { status: "failed", runs: [run({ result: "failed" })] }, 6],
    ["on hold", { status: "on_hold", runs: [] }, 6],
    ["canceled", { status: "canceled", runs: [] }, 6],
    ["done without a change", { status: "done", runs: [run()] }, 6],
    ["split into children", { status: "awaiting_children", runs: [run()] }, 6],
    [
      "an investigation that reported",
      { status: "reported", kind: "investigation", runs: [run()] },
      6,
    ],
    ["running", {}, 3],
  ])(
    "ends in the same way as checkable before the pull request: %s",
    async (_, state, code) => {
      const created = await wait([state], [...LIMITED, "--json"]);
      const checkable = await wait(
        [state],
        ["--for", "checkable", "--timeout", "15s", "--json"],
      );

      expect([created.code, checkable.code]).toEqual([code, code]);
      const { message, ...rest } = JSON.parse(created.stdout);
      const { message: other, ...expected } = JSON.parse(checkable.stdout);
      expect(rest).toEqual(expected);
      expect(message).toBe(
        other
          .replace("待っても PR を確認できるようになりません", STALLED)
          .replace("まだ確認できません", "まだできていません"),
      );
    },
  );

  test("exits with 3 when the time runs out", async () => {
    const result = await wait([{}], LIMITED);

    expect([result.code, result.stdout]).toEqual([3, ""]);
    expect(result.stderr).toContain(
      "待つ上限に達しました。AFK-16 の PR は、まだできていません（進行中）。",
    );
  });

  test.each<[string, State, number]>([
    ["the item is deleted", { deleted: true }, 4],
    ["the server cannot be reached", { down: true }, 5],
  ])("exits when %s", async (_, state, code) => {
    const result = await wait(
      [{}, state],
      // つながらない間は1分待つので、`LIMITED` では足りない。
      [...FOR, "--timeout", "2m"],
    );

    expect(result.code).toBe(code);
  });

  test("tells the conditions in the help and for an unknown one", async () => {
    const help = await cli(["wait", "--help"], {});
    const unknown = await wait([{}], ["--for", "merged"]);

    expect(help.stdout).toContain("（checkable か pull-request）");
    expect(unknown.stderr).toContain(
      "書ける条件は checkable（PR を確認できる）、pull-request（PR ができた）です。",
    );
  });
});

describe("afktory wait --json", () => {
  const WAITED = { number: 16, id: ITEM.id, title: ITEM.title };
  const NOTHING = {
    item: null,
    from: null,
    to: null,
    run: null,
    attention: null,
    pullRequest: null,
    others: [],
  };
  const CHECKABLE = {
    key: `checkable:0192ce07-1111-7000-8000-000000000168:${"a".repeat(40)}`,
    workItemId: "0192ce07-0000-7000-8000-000000000168",
    workItemNumber: 168,
    title: "要件と設計の文書",
    prNumber: 512,
    repository: "acme/web",
    prUrl: "https://github.com/acme/web/pull/512",
  } as const satisfies Factory["checkablePullRequests"][number];
  const PULL_REQUEST = {
    number: 512,
    repository: "acme/web",
    url: "https://github.com/acme/web/pull/512",
  };
  const CHECKABLE_ITEM = {
    number: 168,
    id: CHECKABLE.workItemId,
    title: CHECKABLE.title,
  };
  const BLOCKED = {
    key: "idle:gh_not_logged_in",
    kind: "start_blocked",
    reason: "gh_not_logged_in",
  } as const satisfies Factory["attention"][number];

  /** 1つの理由で返る場面と、そのときの終了コードと JSON。 */
  type Scene = {
    readonly states: readonly State[];
    readonly args?: readonly string[];
    readonly ref?: string | null;
    readonly code: number;
    readonly body: object;
  };

  // 理由を足すと、場面を書くまで型検査が通らない。
  const SCENES: Readonly<Record<WaitEvent, Scene>> = {
    status_changed: {
      states: [{}, { status: "in_review" }],
      code: 0,
      body: {
        ...NOTHING,
        event: "status_changed",
        item: WAITED,
        from: "running",
        to: "in_review",
        message: "AFK-16 進行中 → 確認待ち",
      },
    },
    run_changed: {
      states: [
        { status: "in_review", runs: [RUNNING] },
        { status: "in_review", runs: [run({ result: "succeeded" })] },
      ],
      code: 0,
      body: {
        ...NOTHING,
        event: "run_changed",
        item: WAITED,
        from: "in_review",
        to: "in_review",
        run: {
          id: RUNNING.id,
          attempt: 1,
          revision: false,
          from: "running",
          to: "succeeded",
        },
        message: "AFK-16 確認待ち · 1回目の実行が成功になりました",
      },
    },
    attention_added: {
      states: [{}, { attention: [INPUT_NEEDED] }],
      code: 0,
      body: {
        ...NOTHING,
        event: "attention_added",
        item: WAITED,
        from: "running",
        to: "running",
        attention: INPUT_NEEDED,
        message: "AFK-16 進行中 · 対応が必要: 作業が止まり入力を待っています",
      },
    },
    pull_request_checkable: {
      states: [{}, { checkable: [CHECKABLE] }],
      ref: null,
      code: 0,
      body: {
        ...NOTHING,
        event: "pull_request_checkable",
        item: CHECKABLE_ITEM,
        pullRequest: PULL_REQUEST,
        message: "AFK-168 要件と設計の文書 · PR #512 を確認できます",
      },
    },
    pull_request_created: {
      states: [
        {},
        {
          status: "in_review",
          runs: [
            run({ prNumber: PULL_REQUEST.number, prUrl: PULL_REQUEST.url }),
          ],
        },
      ],
      args: ["--for", "pull-request", "--timeout", "15s"],
      code: 0,
      body: {
        ...NOTHING,
        event: "pull_request_created",
        item: WAITED,
        from: "running",
        to: "in_review",
        pullRequest: PULL_REQUEST,
        message: `AFK-16 ログインを直す · PR #512 ができました · ${PULL_REQUEST.url}`,
      },
    },
    stalled: {
      states: [{}, { status: "failed", runs: [run({ result: "failed" })] }],
      args: ["--for", "checkable"],
      code: 6,
      body: {
        ...NOTHING,
        event: "stalled",
        item: WAITED,
        from: "running",
        to: "failed",
        message:
          "AFK-16 失敗 · 待っても PR を確認できるようになりません · タスクが失敗しました",
      },
    },
    timeout: {
      states: [{}],
      args: ["--timeout", "15s"],
      code: 3,
      body: {
        ...NOTHING,
        event: "timeout",
        item: WAITED,
        from: "running",
        to: "running",
        message: "待つ上限に達しました。AFK-16 は進行中のままです。",
      },
    },
    deleted: {
      states: [{}, { deleted: true }],
      code: 4,
      body: {
        ...NOTHING,
        event: "deleted",
        item: WAITED,
        from: "running",
        message: "待っている間に AFK-16 が削除されました。",
      },
    },
  };

  const waitScene = (scene: Scene) =>
    wait(
      scene.states,
      ["--json", ...(scene.args ?? [])],
      scene.ref === undefined ? "16" : scene.ref,
    );

  test.each(WAIT_EVENTS)("writes one object for %s", async (event) => {
    const scene = SCENES[event];

    const result = await waitScene(scene);

    expect([result.code, JSON.parse(result.stdout)]).toEqual([
      scene.code,
      scene.body,
    ]);
  });

  test("tells a run that started while it waited", async () => {
    const result = await wait(
      [
        { status: "in_review", runs: [run()] },
        {
          status: "in_review",
          runs: [
            run({
              id: "0192ce07-1111-7000-8000-000000000002",
              attempt: 2,
              result: "running",
              originRunId: run().id,
            }),
            run(),
          ],
        },
      ],
      ["--json"],
    );

    expect(JSON.parse(result.stdout).run).toEqual({
      id: "0192ce07-1111-7000-8000-000000000002",
      attempt: 2,
      revision: true,
      from: null,
      to: "running",
    });
  });

  test("tells the run and the turns of the person that came with a change of the status", async () => {
    const paused = {
      key: "paused:0192ce07-1111-7000-8000-000000000009",
      kind: "decision_needed",
      reason: "design_review",
      workItemId: ITEM.id,
      title: ITEM.title,
      workItemNumber: 16,
    } as const satisfies Factory["attention"][number];
    const result = await wait(
      [
        {},
        {
          status: "awaiting_input",
          runs: [run({ result: "failed" })],
          attention: [INPUT_NEEDED, paused],
        },
      ],
      ["--json"],
    );

    expect(JSON.parse(result.stdout)).toMatchObject({
      event: "status_changed",
      run: { from: "running", to: "failed" },
      attention: INPUT_NEEDED,
      others: [
        {
          event: "attention_added",
          item: WAITED,
          attention: paused,
          pullRequest: null,
        },
      ],
    });
  });

  test("calls it a change of the run when a turn of the person came with it", async () => {
    const result = await wait(
      [
        { status: "in_review", runs: [RUNNING] },
        {
          status: "in_review",
          runs: [run({ result: "succeeded" })],
          attention: [INPUT_NEEDED],
        },
      ],
      ["--json"],
    );

    expect(JSON.parse(result.stdout)).toMatchObject({
      event: "run_changed",
      run: { from: "running", to: "succeeded" },
      attention: INPUT_NEEDED,
    });
  });

  test("gives null for what an older server does not tell about a pull request", async () => {
    const result = await wait(
      [{}, { checkable: [CHECKABLE], olderServer: true }],
      ["--json"],
      null,
    );

    expect(JSON.parse(result.stdout).pullRequest).toEqual({
      number: 512,
      repository: null,
      url: null,
    });
  });

  test("lists what was added after the first one in others", async () => {
    const result = await wait(
      [{}, { attention: [INPUT_NEEDED, BLOCKED], checkable: [CHECKABLE] }],
      ["--json"],
      null,
    );

    expect(JSON.parse(result.stdout)).toEqual({
      ...NOTHING,
      event: "attention_added",
      item: WAITED,
      attention: INPUT_NEEDED,
      message: [
        "AFK-16 ログインを直す · 作業が止まり入力を待っています",
        "gh にログインしてください · 自動進行が止まっています",
        "AFK-168 要件と設計の文書 · PR #512 を確認できます",
      ].join("\n"),
      others: [
        {
          ...NOTHING,
          others: undefined,
          event: "attention_added",
          attention: BLOCKED,
        },
        {
          ...NOTHING,
          others: undefined,
          event: "pull_request_checkable",
          item: CHECKABLE_ITEM,
          pullRequest: PULL_REQUEST,
        },
      ],
    });
  });

  test("names no item for a repeated failure", async () => {
    const failure = {
      key: "failures:0192ce07-1111-7000-8000-000000000003",
      kind: "repeated_failure",
      failureKind: "time_exceeded",
      stopped: false,
      workItemId: ITEM.id,
      title: ITEM.title,
      workItemNumber: 16,
    } as const satisfies Factory["attention"][number];
    const result = await wait([{}, { attention: [failure] }], ["--json"], null);

    expect(JSON.parse(result.stdout).item).toBeNull();
  });

  test("tells the timeout without an item", async () => {
    const result = await wait([{}], ["--json", "--timeout", "15s"], null);

    expect([result.code, JSON.parse(result.stdout)]).toEqual([
      3,
      {
        ...NOTHING,
        event: "timeout",
        message:
          "待つ上限に達しました。新しく対応が必要になったものはありません。",
      },
    ]);
  });

  test("tells the timeout that came before the item was read", async () => {
    const result = await wait(
      [{}],
      ["--json", "--timeout", "15s"],
      "16",
      {},
      15_000,
    );

    expect([result.code, JSON.parse(result.stdout)]).toMatchObject([
      3,
      { event: "timeout", item: null, from: null, to: null },
    ]);
  });

  // 端末を書き換えられる文字は、JSON の文字列の中で \uXXXX にして出す。値は変えない。
  test("keeps the title as written, only inside the JSON string", async () => {
    const title = "直す\u202e\x1b[31m";
    const result = await wait([{}, { status: "in_review", title }], ["--json"]);

    expect([
      ["\u202e", "\x1b"].some((char) => result.stdout.includes(char)),
      JSON.parse(result.stdout).item.title,
    ]).toEqual([false, title]);
  });

  test.each([
    ["the item is not found", [{ deleted: true }], 1],
    ["the server cannot be reached", [{}, { down: true }], 5],
  ] as const)("writes nothing on stdout when %s", async (_, states, code) => {
    const result = await wait(states, ["--json"]);

    expect([result.code, result.stdout]).toEqual([code, ""]);
  });
});

// サーバーが起こし直されると、サーバーが覚えている間だけの記録(CI の結果、衝突の印など)は空になり、後で同じ鍵で戻る。
describe.each([
  ["with an item", "16"],
  ["without an item", null],
] as const)("afktory wait across a restart of the server, %s", (_, ref) => {
  const KNOWN = [INPUT_NEEDED];
  const OTHER = {
    ...INPUT_NEEDED,
    key: "input:0192ce07-3333-7000-8000-000000000002",
  };

  test.each<[string, readonly State[]]>([
    [
      "a read failed",
      [{ attention: KNOWN }, { unreadable: true }, {}, { attention: KNOWN }],
    ],
    [
      "the version changed",
      [
        { attention: KNOWN },
        { commit: "b".repeat(40) },
        { commit: "b".repeat(40), attention: KNOWN },
      ],
    ],
    [
      "it came back a few minutes later",
      [
        { attention: KNOWN },
        { unreadable: true },
        { readMs: RESTART_GRACE_MS - 4 * POLL_MS },
        { attention: KNOWN },
      ],
    ],
  ])(
    "does not count what was known when %s and it comes back",
    async (_name, states) => {
      const result = await wait(states, ["--timeout", "10"], ref);

      expect(result.code).toBe(3);
    },
  );

  test.each<[string, readonly State[]]>([
    [
      "the time for it to come back has passed",
      [
        { attention: KNOWN },
        { unreadable: true },
        { readMs: RESTART_GRACE_MS },
        { attention: KNOWN },
      ],
    ],
    [
      "it was seen again after the restart and left once more",
      [
        { attention: KNOWN },
        { unreadable: true },
        { attention: KNOWN },
        {},
        { attention: KNOWN },
      ],
    ],
    [
      "something else was added after the restart",
      [{ attention: KNOWN }, { unreadable: true }, { attention: [OTHER] }],
    ],
  ])("counts it when %s", async (_name, states) => {
    const result = await wait(states, ["--timeout", "10"], ref);

    expect(result.code).toBe(0);
  });
});
