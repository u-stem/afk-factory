/**
 * 「ファクトリーが止まりました · 自動で再開します」を撮る見本。ファクトリーが止まって一時停止になった項目を、見本の DB に足す。
 *
 * ファクトリーが止まった一時停止は、自動進行が入っていれば、枠が空くとすぐに自分で再開する。
 * 撮るには、枠を別の実行が使っている間に足す。足す時機は、流し方(`flow.ts`)の `startRevision` が決める。
 * 枠が空いている間に足すと、足した直後に再開して、一時停止の画面が残らない。
 * 足すのは、サーバーが一時停止にしたときと同じ書き方である(`createPauseInterruptedRuns`)。
 */

import { sql } from "drizzle-orm";

import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const MINUTE_MS = 60 * 1000;

/** 項目の ID と、置く先。プロダクトの ID と、そのプロダクトに登録したリポジトリの正式な表記。 */
export type StoppedTarget = {
  readonly id: string;
  readonly productId: string;
  readonly repository: string;
};

/**
 * 見本の DB に、ファクトリーが止まって一時停止になった項目と、その実行を足す。
 *
 * 実行は、実装の途中で止まった形にする。自分で再開した回数は、0回である。
 *
 * @param db 見本の DB の接続。
 * @param now 今の時刻。止まった時刻は、ここから少し遡る。
 * @param target 項目の ID と、置く先。
 */
export function seedStoppedItem(
  db: AppDatabase,
  now: Date,
  target: StoppedTarget,
): void {
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  const runId = Bun.randomUUIDv7();
  const startedAt = new Date(now.getTime() - 20 * MINUTE_MS);
  items.add({
    id: target.id,
    title: "注文の一覧に、期間の絞り込みを足す",
    kind: "feature",
    description: "注文の一覧を、日付の範囲で絞り込めるようにする。",
    productId: target.productId,
    repository: target.repository,
    source: "ui",
    status: "running",
    createdAt: startedAt,
    updatedAt: startedAt,
  });
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: runId,
    workItemId: target.id,
    attempt: 1,
    repository: target.repository,
    branch: "feature/afk-stopped",
    startedAt,
  });
  runs.update(runId, { phase: "implementing", activeMs: 8 * MINUTE_MS });
  items.setStatus(target.id, "running", "paused", {
    at: now,
    actor: "factory",
    reason: "factory_stopped",
    runId,
    run: {
      result: "paused",
      pauseReason: "factory_stopped",
      pausedAt: now,
      resumeAt: null,
      resumeRequestedAt: null,
    },
  });
}

/**
 * 見本の DB を、パスから開いて、ファクトリーが止まって一時停止になった項目を足す。サーバーが動いている間に呼んでよい(`seedAuditableItemAt` と同じ)。
 *
 * @param databasePath 見本の DB のパス。
 * @param now 今の時刻。
 * @param target 項目の ID と、置く先。
 */
export function seedStoppedItemAt(
  databasePath: string,
  now: Date,
  target: StoppedTarget,
): void {
  const db = openDatabase(databasePath);
  try {
    db.run(sql`PRAGMA busy_timeout = 5000`);
    seedStoppedItem(db, now, target);
  } finally {
    db.$client.close();
  }
}
