import { describe, expect, test } from "bun:test";

import { createGetDockerOverview } from "@/server/application/get-docker-overview";
import { createRunFixture } from "@/server/application/run-fixture.test-support";
import type { DockerProblem } from "@/server/domain/start-blocker";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const runFixture = createRunFixture(NOW);

type World = {
  /** 道具の版。null は、道具がないとき。 */
  readonly version?: string | null;
  readonly problem?: DockerProblem;
  readonly diskUnreadable?: boolean;
  readonly listUnreadable?: boolean;
  readonly usesNoSandbox?: boolean;
  /** 控えのある、作業のフォルダを持つ実行の ID。 */
  readonly recorded?: readonly string[];
};

// run-1 は進行中で VM が動いていて、run-2 は一時停止で VM を止めてある。run-3 のタスクは消えている。run-4 は進行中で、VM がまだない。run-5 は一時停止で、VM が消えている。
async function read(world: World = {}) {
  const calls: string[] = [];
  const items = new Map(
    (["running", "paused", undefined, "running", "paused"] as const).flatMap(
      (status, index) => {
        const number = index + 1;
        const id = `item-${number}`;
        const item = { id, number, title: `Task ${number}`, status };
        return status === undefined ? [] : [[id, { ...item, status }] as const];
      },
    ),
  );
  const sandboxInfo = (name: string, running: boolean) => ({
    name,
    running,
    cpus: 2,
    memoryMib: 2048,
    createdAt: NOW,
  });
  const get = createGetDockerOverview({
    workItems: { findById: (id) => items.get(id) },
    runs: {
      findById: (id) =>
        id === "run-9"
          ? undefined
          : runFixture({ id, workItemId: id.replace("run", "item") }),
    },
    docker: world.usesNoSandbox
      ? undefined
      : {
          tool: {
            version: async () => {
              calls.push("version");
              return world.version === null
                ? undefined
                : (world.version ?? "0.57.0");
            },
            disk: async () => {
              calls.push("disk");
              if (world.diskUnreadable) return undefined;
              return {
                totalBytes: 5000,
                bytesByName: new Map([["afk-run-2", 1200]]),
              };
            },
          },
          readiness: { read: async () => world.problem ?? null },
          records: { list: () => world.recorded ?? [] },
          sandbox: {
            list: async () =>
              world.listUnreadable
                ? undefined
                : [
                    sandboxInfo("afk-run-1", true),
                    sandboxInfo("afk-run-2", false),
                    sandboxInfo("afk-run-3", false),
                    sandboxInfo("mine", true),
                  ],
          },
          usage: { read: async () => undefined },
          turn: (_name, task) => task(),
        },
  });
  return { answer: await get(), calls };
}

const NOT_INSTALLED = {
  version: null,
  problem: "docker_not_ready",
  sandboxes: [],
  diskBytes: null,
} as const;

describe("createGetDockerOverview", () => {
  test("tells the preparation, and the VMs with their work items", async () => {
    const { answer } = await read({ recorded: ["run-1", "run-2", "run-4"] });

    expect(answer).toEqual({
      version: "0.57.0",
      problem: null,
      sandboxes: [
        {
          workItem: { id: "item-1", number: 1, title: "Task 1" },
          sandbox: { state: "running", usage: null },
          diskBytes: null,
        },
        {
          workItem: { id: "item-2", number: 2, title: "Task 2" },
          sandbox: { state: "stopped" },
          diskBytes: 1200,
        },
        {
          workItem: { id: "item-4", number: 4, title: "Task 4" },
          sandbox: { state: "making" },
          diskBytes: null,
        },
      ],
      diskBytes: 5000,
    });
  });

  test("tells what is missing", async () => {
    const { answer } = await read({ problem: "docker_login_missing" });

    expect(answer.problem).toBe("docker_login_missing");
  });

  test("goes on without the disk", async () => {
    const { answer } = await read({ diskUnreadable: true });

    expect(answer).toMatchObject({ version: "0.57.0", diskBytes: null });
  });

  // 行を外すと、VM がなくなったように見えるため。
  test("keeps a VM whose state cannot be read", async () => {
    const { answer } = await read({
      listUnreadable: true,
      recorded: ["run-1"],
    });

    expect(answer.sandboxes.map(({ sandbox }) => sandbox)).toEqual([null]);
  });

  // 控えは、見回りが消すまで残る。
  test.each([
    ["the run is gone", "run-9"],
    ["the work item is gone", "run-3"],
    ["it was stopped and removed by hand", "run-5"],
  ])("leaves out a VM when %s", async (_case, ownerId) => {
    expect((await read({ recorded: [ownerId] })).answer.sandboxes).toEqual([]);
  });

  test("asks nothing more when the tool is missing", async () => {
    expect(await read({ version: null })).toEqual({
      answer: NOT_INSTALLED,
      calls: ["version"],
    });
  });

  test("asks nothing on a server that uses no VM", async () => {
    expect(await read({ usesNoSandbox: true })).toEqual({
      answer: NOT_INSTALLED,
      calls: [],
    });
  });
});
