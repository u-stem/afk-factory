import { describe, expect, test } from "bun:test";

import { createCleanUpRuns } from "@/server/application/clean-up-runs";
import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";

const NOW = new Date("2026-12-04T09:00:00.000Z");

function cleanup(runId: string, removeRunFolder = false): RunCleanup {
  return {
    runId,
    repository: "acme/web",
    branch: `feature/afk-${runId}`,
    removeRunFolder,
    dueAtMs: NOW.getTime(),
  };
}

type Options = {
  due?: readonly RunCleanup[];
  /** 片付ける前に、ほかで消された予定。 */
  gone?: readonly string[];
  failRemoval?: boolean;
  failFolder?: boolean;
  /** 実行の流れが動き出すまでに取り出す予定の数。省くと、流れは動かない。 */
  activeAfter?: number;
  /** 同じリポジトリとブランチを、ほかの実行も使う予定の実行の ID。 */
  sharedBranch?: readonly string[];
};

// 偽の ports で片付けを組み立て、呼び出しと書き込みを記録する。
function setUp(options: Options = {}) {
  const removed: string[] = [];
  const folders: string[] = [];
  const taken: string[] = [];
  const rescheduled: RunCleanup[] = [];
  const errors: [string, unknown][] = [];
  const asked: number[] = [];
  const due = options.due ?? [cleanup("run-1")];
  const cleanUp = createCleanUpRuns({
    cleanups: {
      listDue: (nowMs) => {
        asked.push(nowMs);
        return due;
      },
      take: (runId) => {
        if (options.gone?.includes(runId) === true) return undefined;
        taken.push(runId);
        return due.find((planned) => planned.runId === runId);
      },
      schedule: (planned) => {
        rescheduled.push(planned);
      },
    },
    git: {
      removeWorktree: async (fullName, path, branch) => {
        if (options.failRemoval === true) throw new Error("locked");
        removed.push(`${fullName} ${path} ${branch ?? "(branch kept)"}`);
      },
    },
    folders: {
      remove: async (runId) => {
        if (options.failFolder === true) throw new Error("busy");
        folders.push(runId);
      },
    },
    clock: { now: () => NOW },
    runs: {
      hasOtherOnBranch: (runId) =>
        options.sharedBranch?.includes(runId) === true,
    },
    control: {
      hasActive: () =>
        options.activeAfter !== undefined &&
        taken.length >= options.activeAfter,
    },
    dirs: { runs: "/data/runs" },
    onError: (message, error) => {
      errors.push([message, error]);
    },
  });
  return { cleanUp, removed, folders, taken, rescheduled, errors, asked };
}

describe("createCleanUpRuns", () => {
  test("asks for the cleanups due now", async () => {
    const { cleanUp, asked } = setUp();

    await cleanUp();

    expect(asked).toEqual([NOW.getTime()]);
  });

  test("removes the worktree and the branch of a due cleanup", async () => {
    const { cleanUp, removed } = setUp();

    await cleanUp();

    expect(removed).toEqual([
      "acme/web /data/runs/run-1/worktree feature/afk-run-1",
    ]);
  });

  test("keeps the branch that another run uses", async () => {
    const { cleanUp, removed } = setUp({ sharedBranch: ["run-1"] });

    await cleanUp();

    expect(removed).toEqual([
      "acme/web /data/runs/run-1/worktree (branch kept)",
    ]);
  });

  test.each<[string, boolean, string[]]>([
    ["a purged run", true, ["run-1"]],
    ["another run", false, []],
  ])("removes the run folder only for %s", async (_case, purge, expected) => {
    const { cleanUp, folders } = setUp({ due: [cleanup("run-1", purge)] });

    await cleanUp();

    expect(folders).toEqual(expected);
  });

  test("takes the cleanup out before removing", async () => {
    const { cleanUp, taken } = setUp();

    await cleanUp();

    expect(taken).toEqual(["run-1"]);
  });

  test.each([
    ["the worktree", { failRemoval: true }, cleanup("run-1")],
    ["the run folder", { failFolder: true }, cleanup("run-1", true)],
  ] as const)(
    "puts the cleanup back when %s cannot be removed",
    async (_case, failure, planned) => {
      const { cleanUp, rescheduled } = setUp({ ...failure, due: [planned] });

      await cleanUp();

      expect(rescheduled).toEqual([planned]);
    },
  );

  test("reports a failed cleanup", async () => {
    const { cleanUp, errors } = setUp({ failRemoval: true });

    await cleanUp();

    expect(errors).toEqual([
      ["Failed to clean up run run-1:", new Error("locked")],
    ]);
  });

  test("goes on to the next cleanup after a failure", async () => {
    const { cleanUp, taken } = setUp({
      due: [cleanup("run-1"), cleanup("run-2")],
      failRemoval: true,
    });

    await cleanUp();

    expect(taken).toEqual(["run-1", "run-2"]);
  });

  test("skips a cleanup taken meanwhile", async () => {
    const { cleanUp, removed } = setUp({ gone: ["run-1"] });

    await cleanUp();

    expect(removed).toEqual([]);
  });

  test("counts the cleanups done", async () => {
    const { cleanUp } = setUp({
      due: [cleanup("run-1"), cleanup("run-2"), cleanup("run-3")],
      gone: ["run-3"],
    });

    expect(await cleanUp()).toBe(2);
  });

  test.each([
    ["before the first", 0, []],
    ["after the first", 1, ["run-1"]],
  ])(
    "leaves the cleanups due while a flow is active (%s)",
    async (_case, activeAfter, expected) => {
      const { cleanUp, taken } = setUp({
        due: [cleanup("run-1"), cleanup("run-2")],
        activeAfter,
      });

      await cleanUp();

      expect(taken).toEqual(expected);
    },
  );

  test("does not count a failed cleanup", async () => {
    const { cleanUp } = setUp({ failRemoval: true });

    expect(await cleanUp()).toBe(0);
  });
});
