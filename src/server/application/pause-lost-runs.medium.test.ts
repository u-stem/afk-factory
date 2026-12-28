import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { createFactoryActivity } from "@/server/application/factory-activity";
import { listOccupiedRuns } from "@/server/application/occupied-runs";
import { createPauseLostRuns } from "@/server/application/pause-lost-runs";
import {
  livePausedRuns,
  resumesByItself,
} from "@/server/application/paused-runs";
import { createRunControl } from "@/server/application/run-control";
import { createRunWorkItem } from "@/server/application/run-work-item";
import {
  fakeContext,
  NO_GIT,
} from "@/server/application/run-work-item-context.test-support";
import { MAX_AUTO_RESUMES_AFTER_STOP } from "@/server/domain/run";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunCleanupRepository } from "@/server/infrastructure/db/sqlite-run-cleanup-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

// 保存先は本物(SQLite)で、実行の流れが失敗を書けずに終わる所から、ファクトリーが起こし直さずに立て直す所までを通す。

const AT = new Date("2026-12-22T09:00:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// 進行中のタスク item-a と、その実行 run-1。準備は、複製を最新にできずに失敗する。
// 失敗を書く最後の `setStatus` は、`failures` 回まで投げる。
function world(failures: number) {
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  const control = createRunControl();
  items.add({
    id: "item-a",
    source: "ui",
    title: "Title",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "running",
    createdAt: AT,
    updatedAt: AT,
  });
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-a",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: AT,
  });
  let left = failures;
  const flaky: typeof items = {
    ...items,
    setStatus: (id, from, to, change) => {
      if (to === "failed" && left > 0) {
        left -= 1;
        throw new Error("database is locked");
      }
      return items.setStatus(id, from, to, change);
    },
  };
  const runWorkItem = createRunWorkItem({
    ...fakeContext(AT).deps,
    runs,
    workItems: flaky,
    control,
    git: {
      ...NO_GIT,
      sync: async () => ({ ok: false, detail: "no network" }),
    },
  });
  const pauseLost = createPauseLostRuns({
    countError: () => {},
    runs,
    workItems: items,
    cleanups: createSqliteRunCleanupRepository(db),
    control,
    clock: { now: () => AT },
    log: () => undefined,
    logError: () => undefined,
  });
  const activity = createFactoryActivity({
    runs,
    workItems: items,
    control,
    processes: { activeCount: () => 0 },
    work: { count: () => 0 },
  });
  // 流れは、失敗を書けなければ、例外で終わる。
  const flow = () => runWorkItem("run-1").catch(() => undefined);
  const resumable = () =>
    livePausedRuns({ runs, workItems: items }).filter((run) =>
      resumesByItself(run, AT),
    );
  // 着手の自動の再開と同じ書き込み。
  const resume = () =>
    items.setStatus("item-a", "paused", "running", {
      at: AT,
      actor: "factory",
      reason: "factory_stopped_resume",
      runId: "run-1",
      run: { result: "running", pauseReason: null, pausedAt: null },
    });
  const slots = () => listOccupiedRuns({ runs, control });
  return {
    items,
    runs,
    control,
    runWorkItem,
    flow,
    pauseLost,
    activity,
    resumable,
    resume,
    slots,
  };
}

// 立て直しが1回の回で決めてよいのは、この前提があるためである。
describe("the start of a flow", () => {
  test("registers the flow before the call returns", async () => {
    const { runWorkItem, control } = world(0);

    const running = runWorkItem("run-1");
    const active = control.isActive("run-1");
    await running;

    expect(active).toBe(true);
  });
});

describe("a run whose flow ended without writing how it ended", () => {
  test("is left running by the flow itself", async () => {
    const { flow, runs } = world(1);

    await flow();

    expect(runs.findById("run-1")?.result).toBe("running");
  });

  test("gives its slot back without a restart", async () => {
    const { flow, pauseLost, slots } = world(1);
    await flow();

    pauseLost();

    expect(slots()).toEqual([]);
  });

  test("no longer counts as work in flight", async () => {
    const { flow, pauseLost, activity } = world(1);
    await flow();

    pauseLost();

    expect(activity.inFlight()).toBe(false);
  });

  test("leaves the item paused because the factory stopped", async () => {
    const { flow, pauseLost, items } = world(1);
    await flow();

    pauseLost();

    expect(items.findById("item-a")?.status).toBe("paused");
  });

  test("is resumed by the factory like after a restart", async () => {
    const { flow, pauseLost, resumable } = world(1);
    await flow();

    pauseLost();

    expect(resumable().map((run) => run.id)).toEqual(["run-1"]);
  });

  test("stays paused for a person once the writes failed as often as the factory resumes", async () => {
    const { flow, pauseLost, items, resumable, resume } = world(
      Number.POSITIVE_INFINITY,
    );
    for (let count = 0; count < MAX_AUTO_RESUMES_AFTER_STOP; count += 1) {
      await flow();
      pauseLost();
      resume();
    }
    await flow();

    pauseLost();

    expect({
      status: items.findById("item-a")?.status,
      resumable: resumable(),
    }).toEqual({ status: "paused", resumable: [] });
  });

  test("gives the slot back even after its item was trashed", async () => {
    const { flow, pauseLost, items, slots } = world(1);
    await flow();
    items.markDeleted("item-a", AT);

    pauseLost();

    expect(slots()).toEqual([]);
  });
});
