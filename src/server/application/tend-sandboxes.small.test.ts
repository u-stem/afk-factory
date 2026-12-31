import { describe, expect, test } from "bun:test";

import type { Run } from "@/server/application/ports/run-repository";
import type {
  SandboxInfo,
  SandboxOutcome,
} from "@/server/application/ports/run-sandbox";
import { createRunFixture } from "@/server/application/run-fixture.test-support";
import { createTendSandboxes } from "@/server/application/tend-sandboxes";
import type { WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const runFixture = createRunFixture(NOW);
const FAILED: SandboxOutcome = {
  ok: false,
  reason: "refused",
  output: "busy",
};

type World = {
  /** 控えのある実行の ID。 */
  records?: readonly string[];
  /** タスク `item-0` の実行。新しい順。 */
  runs?: readonly Run[];
  status?: WorkItemStatus;
  /** 流れの残っている実行の ID。 */
  active?: readonly string[];
  /** 動いている VM の名前。undefined なら、一覧を読めない。 */
  running?: readonly string[] | undefined;
  stopped?: readonly string[];
  /** `run-1` の VM を止めるか消した結果。見回りの回ごとに1つ。省くと、1回の成功。 */
  outcomes?: readonly SandboxOutcome[];
  /** 順番を待つ間に起きること。 */
  whileWaiting?: (world: { runs: Run[] }) => void;
};

const ended = (overrides: Partial<Run> = {}) =>
  runFixture({ id: "run-1", result: "succeeded", ...overrides });

const info = (name: string, running: boolean): SandboxInfo => ({
  name,
  running,
  cpus: 2,
  memoryMib: 2048,
  createdAt: NOW,
  writable: [],
});

async function tend(world: World) {
  const runs = [...(world.runs ?? [ended()])];
  const records = [...(world.records ?? ["run-1"])];
  const calls: string[] = [];
  const errors: string[] = [];
  const turns: string[] = [];
  let outcome: SandboxOutcome = { ok: true };
  const { running = ["afk-run-1"], stopped = [] } = world;
  const tendSandboxes = createTendSandboxes({
    records: {
      list: () => [...records],
      remove: (ownerId) => {
        records.splice(records.indexOf(ownerId), 1);
      },
    },
    sandbox: {
      list: async () => {
        calls.push("list");
        return "running" in world && world.running === undefined
          ? undefined
          : [
              ...running.map((name) => info(name, true)),
              ...stopped.map((name) => info(name, false)),
            ];
      },
      stop: async (name) => {
        calls.push(`stop ${name}`);
        return outcome;
      },
      remove: async (name) => {
        calls.push(`remove ${name}`);
        return name === "afk-run-1" ? outcome : { ok: true };
      },
    },
    turn: async (name, task) => {
      turns.push(name);
      world.whileWaiting?.({ runs });
      return task();
    },
    runs: {
      listRunning: () => runs.filter((run) => run.result === "running"),
      findById: (id) => runs.find((run) => run.id === id),
      listLatest: () => {
        const [latest] = runs;
        return new Map(latest === undefined ? [] : [["item-0", latest]]);
      },
    },
    workItems: {
      findById: () =>
        world.status === undefined ? undefined : { status: world.status },
    },
    control: { activeRunIds: () => world.active ?? [] },
    onError: (message, error) => {
      errors.push(`${message} ${String(error)}`);
    },
  });
  for (outcome of world.outcomes ?? [outcome]) await tendSandboxes();
  return { calls: calls.slice(1), all: calls, records, errors, turns };
}

describe("createTendSandboxes", () => {
  // `sbx` を呼ぶと、常駐のプロセスが起きるため。
  test("does not call sbx when no sandbox was made", async () => {
    expect((await tend({ records: [] })).all).toEqual([]);
  });

  test.each([
    "done",
    "failed",
    "canceled",
    "in_review",
    "reported",
    "todo",
  ] as const)("removes the sandbox of a task that is %s", async (status) => {
    const { calls, records } = await tend({ status });

    expect([calls, records]).toEqual([["remove afk-run-1"], []]);
  });

  test.each(["paused", "awaiting_input"] as const)(
    "stops the sandbox of a task that is %s, and keeps it",
    async (status) => {
      const { calls, records } = await tend({ status });

      expect([calls, records]).toEqual([["stop afk-run-1"], ["run-1"]]);
    },
  );

  test("leaves a sandbox that is already stopped", async () => {
    const { calls } = await tend({
      status: "paused",
      running: [],
      stopped: ["afk-run-1"],
    });

    expect(calls).toEqual([]);
  });

  test("touches no sandbox when it cannot list them", async () => {
    const { calls, errors } = await tend({
      status: "done",
      running: undefined,
    });

    expect([calls, errors]).toEqual([
      [],
      ["Failed to tend the sandboxes: Error: could not list them"],
    ]);
  });

  test("leaves the sandbox of a task that is in progress", async () => {
    expect((await tend({ status: "running" })).calls).toEqual([]);
  });

  test("leaves the sandbox of a running run", async () => {
    const runs = [ended({ result: "running" })];

    expect((await tend({ status: "paused", runs })).calls).toEqual([]);
  });

  // 止めた後も、流れは、作業のフォルダと VM に触れ続ける。
  test("leaves the sandbox until the flow of a stopped run has ended", async () => {
    const { calls } = await tend({ status: "canceled", active: ["run-1"] });

    expect(calls).toEqual([]);
  });

  test("leaves the sandbox that a fix of the pull request uses", async () => {
    const runs = [runFixture({ id: "run-2", originRunId: "run-1" }), ended()];

    expect((await tend({ status: "running", runs })).calls).toEqual([]);
  });

  // 流れが使うのは、作業のフォルダを持つ実行の VM である。
  test("leaves the sandbox until the flow of a stopped fix has ended", async () => {
    const runs = [
      ended({ id: "run-2", originRunId: "run-1", result: "canceled" }),
      ended(),
    ];

    expect(
      (await tend({ status: "canceled", runs, active: ["run-2"] })).calls,
    ).toEqual([]);
  });

  test("keeps the sandbox for a continuation that waits again", async () => {
    const runs = [
      ended({ id: "run-2", continuesRunId: "run-1", result: "failed" }),
      ended({ result: "failed" }),
    ];

    expect((await tend({ status: "awaiting_input", runs })).calls).toEqual([
      "stop afk-run-1",
    ]);
  });

  test("removes the sandbox of the run before a retry", async () => {
    const runs = [ended({ id: "run-2", result: "paused" }), ended()];

    expect((await tend({ status: "paused", runs })).calls).toEqual([
      "remove afk-run-1",
    ]);
  });

  test("removes the sandbox of a deleted task", async () => {
    expect((await tend({})).calls).toEqual(["remove afk-run-1"]);
  });

  test("removes the sandbox of a run that is gone", async () => {
    expect((await tend({ runs: [] })).calls).toEqual(["remove afk-run-1"]);
  });

  // 順番を待つ間に再開した実行の VM を、止めないため。
  test("decides only when its turn comes", async () => {
    const { calls } = await tend({
      status: "paused",
      runs: [ended({ result: "paused" })],
      whileWaiting: ({ runs }) => {
        runs[0] = ended({ result: "running" });
      },
    });

    expect(calls).toEqual([]);
  });

  // VM を起こす側と、同じ名前で待ち合わせる。
  test("waits for the turn of the sandbox by its name", async () => {
    expect((await tend({ status: "done" })).turns).toEqual(["afk-run-1"]);
  });

  // 見回りのたびに記録すると、内部エラーの急増に見える。
  test("reports a failure that goes on only once", async () => {
    const { calls, errors } = await tend({
      status: "done",
      outcomes: [FAILED, FAILED],
    });

    expect([calls, errors]).toEqual([
      ["remove afk-run-1", "list", "remove afk-run-1"],
      ["Failed to tend the sandbox of run run-1: Error: refused busy"],
    ]);
  });

  test("reports a failure again after a round that went well", async () => {
    const { errors } = await tend({
      status: "paused",
      outcomes: [FAILED, { ok: true }, FAILED],
    });

    expect(errors).toHaveLength(2);
  });

  test("keeps the record and goes on when a sandbox cannot be removed", async () => {
    const result = await tend({
      records: ["run-1", "run-9"],
      status: "done",
      outcomes: [FAILED],
    });

    expect(result).toMatchObject({
      calls: ["remove afk-run-1", "remove afk-run-9"],
      records: ["run-1"],
      errors: ["Failed to tend the sandbox of run run-1: Error: refused busy"],
    });
  });
});
