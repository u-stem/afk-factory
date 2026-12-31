import { describe, expect, test } from "bun:test";

import { createGetRunSandbox } from "@/server/application/get-run-sandbox";
import { createRunFixture } from "@/server/application/run-fixture.test-support";
import type { SandboxUsage } from "@/server/domain/sandbox-usage";
import type { WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const runFixture = createRunFixture(NOW);
const USAGE: SandboxUsage = {
  memory: { used: 1, total: 2 },
  containers: [],
  omittedContainers: 0,
};

type World = {
  readonly status?: WorkItemStatus;
  /** 錠を待つ間に変わる、タスクの状態。 */
  readonly statusAfterWait?: WorkItemStatus;
  /** 読むたびの、VM が動いているか。null は、VM がないとき。"unreadable" は、一覧を読めないとき。最後の値は、繰り返す。 */
  readonly running?: readonly (boolean | null | "unreadable")[];
  readonly usage?: SandboxUsage;
  /** VM の控えがあるか。省くと、ある。 */
  readonly recorded?: boolean;
  /** 最新の実行が続ける、前の実行の ID。 */
  readonly continues?: string;
  readonly hasRun?: boolean;
  readonly usesNoSandbox?: boolean;
  /** 錠を待ちきれないか。 */
  readonly busy?: boolean;
};

async function read(world: World = {}, id = "item-1") {
  const calls: string[] = [];
  let status = world.status ?? "running";
  const answers = [...(world.running ?? [true])];
  const run = runFixture({
    id: "run-2",
    workItemId: "item-1",
    continuesRunId: world.continues ?? null,
  });
  const owner = world.continues ?? "run-2";
  const get = createGetRunSandbox({
    workItems: {
      findById: (one) => (one === "item-1" ? { status } : undefined),
    },
    runs: {
      listLatest: () =>
        new Map(world.hasRun === false ? [] : [["item-1", run]]),
    },
    sandboxes: world.usesNoSandbox
      ? undefined
      : {
          records: { list: () => (world.recorded === false ? [] : [owner]) },
          sandbox: {
            list: async () => {
              calls.push("list");
              const answer = answers.length > 1 ? answers.shift() : answers[0];
              if (answer === "unreadable") return undefined;
              if (answer === null || answer === undefined) return [];
              return [
                {
                  name: `afk-${owner}`,
                  running: answer,
                  cpus: 2,
                  memoryMib: 2048,
                  createdAt: NOW,
                  writable: [],
                },
              ];
            },
          },
          usage: {
            read: async (name) => {
              calls.push(`usage ${name}`);
              return world.usage;
            },
          },
          turn: async (name, task) => {
            calls.push(`turn ${name}`);
            status = world.statusAfterWait ?? status;
            return world.busy ? undefined : task();
          },
        },
  });
  return { answer: await get(id), calls };
}

describe("createGetRunSandbox", () => {
  // 読む途中で片付けが止めると、読むコマンドが、止めた VM を起こすため。
  test("reads a running sandbox in its turn, after it looked again", async () => {
    const { answer, calls } = await read({ usage: USAGE });

    expect(answer).toEqual({ sandbox: { state: "running", usage: USAGE } });
    expect(calls).toEqual([
      "list",
      "turn afk-run-2",
      "list",
      "usage afk-run-2",
    ]);
  });

  test("finds the sandbox of the run that a continuation goes on from", async () => {
    const { calls } = await read({ continues: "run-1" });

    expect(calls.at(-1)).toBe("usage afk-run-1");
  });

  test("tells that a sandbox runs even when its inside cannot be read", async () => {
    expect((await read()).answer).toEqual({
      sandbox: { state: "running", usage: null },
    });
  });

  test("does not wake a sandbox that was stopped while it waited", async () => {
    const { answer, calls } = await read({
      running: [true, false],
      statusAfterWait: "paused",
    });

    expect(answer).toEqual({ sandbox: { state: "stopped" } });
    expect(calls).not.toContain("usage afk-run-2");
  });

  test("tells of no sandbox when the run ended while it waited", async () => {
    const { answer } = await read({
      running: [true, null],
      statusAfterWait: "in_review",
    });

    expect(answer).toEqual({ sandbox: null });
  });

  test.each([
    ["is being made", null, "running", { state: "making" }],
    ["is being started", false, "running", { state: "making" }],
    ["is kept", false, "paused", { state: "stopped" }],
    ["is gone", null, "paused", null],
  ] as const)(
    "tells the state of a sandbox that %s",
    async (_case, running, status, sandbox) => {
      const { answer } = await read({ running: [running], status });

      expect(answer).toEqual({ sandbox });
    },
  );

  // VM がないことと取り違えると、画面から箱が消えるため。
  test.each([
    ["at first", ["unreadable"]],
    ["after it waited for its turn", [true, "unreadable"]],
  ] as const)(
    "tells that the sandboxes could not be listed %s",
    async (_case, running) => {
      expect((await read({ running })).answer).toBe("unreadable");
    },
  );

  // 片付けの途中の VM を待って、画面を止めないため。
  test("tells that it could not be read when its turn does not come", async () => {
    expect((await read({ busy: true })).answer).toBe("unreadable");
  });

  // Docker を使わない利用者の Mac で、`sbx` を動かさないため。
  test.each([
    ["the run uses no sandbox", { recorded: false }],
    ["the item has no run", { hasRun: false }],
    ["the server uses no sandbox", { usesNoSandbox: true }],
  ] as const)("asks nothing when %s", async (_case, world) => {
    expect(await read(world)).toEqual({ answer: { sandbox: null }, calls: [] });
  });

  test("knows no item of another id", async () => {
    expect((await read({}, "item-9")).answer).toBeUndefined();
  });
});
