import { describe, expect, test } from "bun:test";

import { createCleanUpRuns } from "@/server/application/clean-up-runs";
import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";
import type { Run } from "@/server/application/ports/run-repository";
import { createRunFixture } from "@/server/application/run-fixture.test-support";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";

const runFixture = createRunFixture(new Date("2026-12-03T09:00:00.000Z"));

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

// 中止のために残している予定。時刻は、中止した時刻である。
function canceled(runId: string, at: string): RunCleanup {
  return { ...cleanup(runId), dueAtMs: Date.parse(at), afterCancel: true };
}

type Options = {
  due?: readonly RunCleanup[];
  /** 片付ける前に、ほかで消された予定。 */
  gone?: readonly string[];
  /** 中止した作業を残す日数。片付けの確かめのたびに読む。省くと3日。 */
  days?: () => 1 | 3 | 30;
  /** worktree を消したときに呼ぶ。 */
  onRemove?: () => void;
  /** 一覧を読んだ後に、書き直された予定。 */
  replaced?: readonly RunCleanup[];
  failRemoval?: boolean;
  failFolder?: boolean;
  /** 進行中の実行。 */
  running?: readonly Run[];
  /** 止めた後も流れが残っている実行。行は、止まった状態で残っている。 */
  draining?: readonly Run[];
  /** 流れだけが残っていて、行のない実行の ID。 */
  orphans?: readonly string[];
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
  const asked: [number, number][] = [];
  const due = options.due ?? [cleanup("run-1")];
  const cleanUp = createCleanUpRuns({
    cleanups: {
      listDue: (nowMs, canceledBeforeMs) => {
        asked.push([nowMs, canceledBeforeMs]);
        return due;
      },
      take: (runId) => {
        if (options.gone?.includes(runId) === true) return undefined;
        taken.push(runId);
        return [...(options.replaced ?? []), ...due].find(
          (planned) => planned.runId === runId,
        );
      },
      schedule: (planned) => {
        rescheduled.push(planned);
      },
    },
    git: {
      removeWorktree: async (fullName, path, branch) => {
        if (options.failRemoval === true) throw new Error("locked");
        removed.push(`${fullName} ${path} ${branch ?? "(branch kept)"}`);
        options.onRemove?.();
      },
    },
    folders: {
      remove: async (runId) => {
        if (options.failFolder === true) throw new Error("busy");
        folders.push(runId);
      },
    },
    clock: { now: () => NOW },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        canceledWorkDays: options.days?.() ?? 3,
      }),
    },
    runs: {
      hasOtherOnBranch: (runId) =>
        options.sharedBranch?.includes(runId) === true,
      listRunning: () => options.running ?? [],
      findById: (id) =>
        [...(options.running ?? []), ...(options.draining ?? [])].find(
          (run) => run.id === id,
        ),
    },
    control: {
      activeRunIds: () => [
        ...(options.running ?? []).map((run) => run.id),
        ...(options.draining ?? []).map((run) => run.id),
        ...(options.orphans ?? []),
      ],
    },
    dirs: { runs: "/data/runs" },
    onError: (message, error) => {
      errors.push([message, error]);
    },
  });
  return { cleanUp, removed, folders, taken, rescheduled, errors, asked };
}

describe("createCleanUpRuns", () => {
  test("asks for the cleanups due now, and the canceled work older than the setting", async () => {
    const { cleanUp, asked } = setUp();

    await cleanUp();

    expect(asked).toEqual([
      [NOW.getTime(), new Date("2026-12-01T09:00:00.000Z").getTime()],
    ]);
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

  test("removes the canceled work that is exactly as old as the setting", async () => {
    const { cleanUp, removed } = setUp({
      due: [canceled("run-1", "2026-12-01T09:00:00.000Z")],
    });

    await cleanUp();

    expect(removed).toHaveLength(1);
  });

  test("keeps the rest when a longer time is chosen during the round", async () => {
    let days: 1 | 30 = 1;
    const { cleanUp, rescheduled } = setUp({
      due: [
        canceled("run-1", "2026-12-01T09:00:00.000Z"),
        canceled("run-2", "2026-12-02T09:00:00.000Z"),
      ],
      days: () => days,
      onRemove: () => {
        days = 30;
      },
    });

    await cleanUp();

    expect(rescheduled.map(({ runId }) => runId)).toEqual(["run-2"]);
  });

  test("keeps the work restored and canceled again meanwhile", async () => {
    const { cleanUp, removed } = setUp({
      replaced: [{ ...cleanup("run-1"), afterCancel: true }],
    });

    await cleanUp();

    expect(removed).toEqual([]);
  });

  test("puts back the cleanup of the work canceled again meanwhile", async () => {
    const again: RunCleanup = { ...cleanup("run-1"), afterCancel: true };
    const { cleanUp, rescheduled } = setUp({ replaced: [again] });

    await cleanUp();

    expect(rescheduled).toEqual([again]);
  });

  test("counts the cleanups done", async () => {
    const { cleanUp } = setUp({
      due: [cleanup("run-1"), cleanup("run-2"), cleanup("run-3")],
      gone: ["run-3"],
    });

    expect(await cleanUp()).toBe(2);
  });

  test("skips the cleanup of a worktree whose run is going", async () => {
    const { cleanUp, taken } = setUp({
      due: [cleanup("run-1")],
      running: [runFixture({ id: "run-1" })],
    });

    await cleanUp();

    expect(taken).toEqual([]);
  });

  test("cleans the others while one run is going", async () => {
    const { cleanUp, removed } = setUp({
      due: [cleanup("run-1"), cleanup("run-2")],
      running: [runFixture({ id: "run-1" })],
    });

    await cleanUp();

    expect(removed).toEqual([
      "acme/web /data/runs/run-2/worktree feature/afk-run-2",
    ]);
  });

  test("skips the cleanup of a worktree that a stopped flow still uses", async () => {
    const { cleanUp, taken } = setUp({
      due: [cleanup("run-1")],
      draining: [runFixture({ id: "run-1", result: "canceled" })],
    });

    await cleanUp();

    expect(taken).toEqual([]);
  });

  test("skips the cleanup of a worktree that a revision run works in", async () => {
    const { cleanUp, taken } = setUp({
      due: [cleanup("run-1")],
      running: [runFixture({ id: "run-2", continuesRunId: "run-1" })],
    });

    await cleanUp();

    expect(taken).toEqual([]);
  });

  test("skips the cleanup of a run whose flow has no row", async () => {
    const { cleanUp, taken } = setUp({
      due: [cleanup("run-1")],
      orphans: ["run-1"],
    });

    await cleanUp();

    expect(taken).toEqual([]);
  });

  test("counts only the cleanups it did", async () => {
    const { cleanUp } = setUp({
      due: [cleanup("run-1"), cleanup("run-2")],
      running: [runFixture({ id: "run-1" })],
    });

    expect(await cleanUp()).toBe(1);
  });

  test("does not count a failed cleanup", async () => {
    const { cleanUp } = setUp({ failRemoval: true });

    expect(await cleanUp()).toBe(0);
  });
});
