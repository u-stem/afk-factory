import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createPauseInterruptedRuns } from "@/server/application/pause-interrupted-runs";
import {
  livePausedRuns,
  resumesByItself,
} from "@/server/application/paused-runs";
import type { ChildProcessSurvivors } from "@/server/application/ports/child-process-survivors";
import { MAX_AUTO_RESUMES_AFTER_STOP } from "@/server/domain/run";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunCleanupRepository } from "@/server/infrastructure/db/sqlite-run-cleanup-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { createProcessLedger } from "@/server/infrastructure/process/process-ledger";
import { startCommand } from "@/server/infrastructure/process/spawn-command";

// 保存先は本物(SQLite)で、止まって途中になった実行を一時停止にする所から、
// ファクトリーが自分で再開してよいかを決める所までを通す。
// ファクトリーが自分で再開できるのは、一時停止にした実行だけであることと、再開の回数の上限を確かめる。

const AT = new Date("2026-12-09T09:00:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// 進行中のタスク item-a と、その実行 run-1。前のプロセスが止まって、途中のまま残った状態。
function interrupted() {
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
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
  return { items, runs };
}

// サーバーの起動で呼ぶ、一時停止にする関数と、自分で再開する実行を選ぶ読み。
function server(survivors: ChildProcessSurvivors = { reap: () => 0 }) {
  const { items, runs } = interrupted();
  const pause = createPauseInterruptedRuns({
    survivors,
    runs,
    workItems: items,
    cleanups: createSqliteRunCleanupRepository(db),
    clock: { now: () => AT },
  });
  // 自分で再開してよい実行の ID。選ぶ読みは、一時停止の実行からだけ選ぶ。
  const resumable = () =>
    livePausedRuns({ runs, workItems: items })
      .filter((run) => resumesByItself(run, AT))
      .map((run) => run.id);
  // 着手の再開と同じ書き込み(`resumeRun`)。ファクトリーが自分で再開した行と、人の再開の行を、履歴に残す。
  const resume = (by: "factory" | "human") =>
    items.setStatus("item-a", "paused", "running", {
      at: AT,
      actor: by,
      reason: by === "factory" ? "factory_stopped_resume" : "resume",
      runId: "run-1",
      run: { result: "running", pauseReason: null, pausedAt: null },
    });
  return { items, pause, resumable, resume };
}

describe("resuming by itself after the factory stopped", () => {
  test("picks no run while the previous process may still hold it", () => {
    const { resumable } = server();

    expect(resumable()).toEqual([]);
  });

  test("picks the run once it is paused at start", () => {
    const { pause, resumable } = server();

    pause();

    expect(resumable()).toEqual(["run-1"]);
  });

  test("picks the run again after one resume that the factory made", () => {
    const { pause, resumable, resume } = server();
    pause();
    resume("factory");
    pause();

    expect(resumable()).toEqual(["run-1"]);
  });

  test("stops picking the run once the factory resumed it as often as allowed", () => {
    const { pause, resumable, resume } = server();
    for (let count = 0; count < MAX_AUTO_RESUMES_AFTER_STOP; count += 1) {
      pause();
      resume("factory");
    }
    pause();

    expect(resumable()).toEqual([]);
  });

  test("leaves the item paused for a person once the allowance is used up", () => {
    const { items, pause, resume } = server();
    for (let count = 0; count < MAX_AUTO_RESUMES_AFTER_STOP; count += 1) {
      pause();
      resume("factory");
    }
    pause();

    expect(items.findById("item-a")?.status).toBe("paused");
  });

  test("does not use up the allowance by the resumes that a person made", () => {
    const { pause, resumable, resume } = server();
    for (let count = 0; count < MAX_AUTO_RESUMES_AFTER_STOP + 1; count += 1) {
      pause();
      resume("human");
    }
    pause();

    expect(resumable()).toEqual(["run-1"]);
  });

  test("does not give the allowance back after a person resumed the run", () => {
    const { pause, resumable, resume } = server();
    for (let count = 0; count < MAX_AUTO_RESUMES_AFTER_STOP; count += 1) {
      pause();
      resume("factory");
    }
    pause();
    resume("human");
    pause();

    expect(resumable()).toEqual([]);
  });
});

describe("two runs that were going when the server stopped", () => {
  // 進行中のタスク item-a と item-b の実行 run-1 と run-2。別のリポジトリを使っている。
  function twoInterrupted() {
    const { items, runs } = interrupted();
    items.add({
      id: "item-b",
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
      id: "run-2",
      workItemId: "item-b",
      attempt: 1,
      repository: "acme/api",
      branch: "feature/afk-2",
      startedAt: AT,
    });
    createPauseInterruptedRuns({
      survivors: { reap: () => 0 },
      runs,
      workItems: items,
      cleanups: createSqliteRunCleanupRepository(db),
      clock: { now: () => AT },
    })();
    return { items, runs };
  }

  test("pauses both runs", () => {
    const { items, runs } = twoInterrupted();

    expect(
      livePausedRuns({ runs, workItems: items })
        .map((run) => run.id)
        .sort(),
    ).toEqual(["run-1", "run-2"]);
  });

  test("leaves no run going", () => {
    const { runs } = twoInterrupted();

    expect(runs.listRunning()).toEqual([]);
  });
});

describe("a child that the previous process left behind", () => {
  test("is stopped before the run is picked for a resume", async () => {
    const folder = mkdtempSync(join(tmpdir(), "pause-interrupted-"));
    try {
      const child = startCommand(["sleep", "60"], {
        cwd: folder,
        env: { PATH: process.env["PATH"] ?? "" },
      });
      if (child === undefined) throw new Error("sleep did not start");
      const ledger = createProcessLedger({ dir: join(folder, "children") });
      // 記録を消す関数を呼ばない。サーバーが強制終了で消えた姿である。
      ledger.record(child.pid);
      await ledger.settled();
      const { pause, resumable } = server(ledger);

      pause();

      expect([await exitedWithin(child, 3000), resumable()]).toEqual([
        true,
        ["run-1"],
      ]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

// 子が、最長 `waitMs` ミリ秒のうちに終わるか。
async function exitedWithin(
  child: { readonly exited: Promise<number> },
  waitMs: number,
): Promise<boolean> {
  return (
    (await Promise.race([
      child.exited.then(() => true),
      Bun.sleep(waitMs).then(() => false),
    ])) === true
  );
}
