/**
 * 「監査する」を撮る見本。完了して、マージした PR を持ち、まだ監査していない項目を、見本の DB に足す。
 *
 * 見本の流れの本物の監査は、期間(14日)の中でマージした PR を足し、過去の監査の見本(`audit-fixtures.ts`)は、番号のある PR の実行を先頭から使う。
 * この項目は、どちらにも使われないよう、次のとおりに足す。
 * - マージを40日前にして、期間の外に置く。人が頼む監査は、期間を問わないので、頼める
 * - 過去の監査の見本より後に足す。足す順で、PR の実行を使われない
 * 項目は、統計の PR のタブの既定の期間(4週)の外に置くので、既定の期間の数字を変えない。
 * 項目は、マージのコミットの CI を待つ状態で足し、通った記録で完了にする。サーバーが完了にするのと同じ書き方である。
 */

import { sql } from "drizzle-orm";

import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { workItemStatusChanges } from "@/server/infrastructure/db/schema";
import { createSqlitePostMergeWatchStore } from "@/server/infrastructure/db/sqlite-post-merge-watch-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** 見本の流れの偽の gh が使う番号と重ならない、PR の番号。 */
const PULL_REQUEST_NUMBER = 9001;

/** 項目を置く先。プロダクトの ID と、そのプロダクトに登録したリポジトリの正式な表記。 */
export type AuditableTarget = {
  /** 足す項目の ID。省くと、新しい ID を決める。 */
  readonly id?: string;
  readonly productId: string;
  readonly repository: string;
};

/**
 * 見本の DB に、完了して、マージした PR を持ち、まだ監査していない項目を足す。
 *
 * @param db 見本の DB の接続。
 * @param now 今の時刻。マージの日は、ここから遡る。
 * @param target 項目を置くプロダクトと、PR のリポジトリ。
 * @returns 足した項目の ID。
 */
export function seedAuditableItem(
  db: AppDatabase,
  now: Date,
  target: AuditableTarget,
): string {
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  const itemId = target.id ?? Bun.randomUUIDv7();
  const runId = Bun.randomUUIDv7();
  const startedAt = new Date(now.getTime() - 40 * DAY_MS - 2 * HOUR_MS);
  const reviewedAt = new Date(startedAt.getTime() + 30 * MINUTE_MS);
  const mergedAt = new Date(now.getTime() - 40 * DAY_MS);
  items.add({
    id: itemId,
    title: "検索の候補を、入力の途中から出す",
    kind: "feature",
    description: "検索ボックスに、入力の途中から候補を出す。",
    productId: target.productId,
    repository: target.repository,
    source: "ui",
    status: "merge_checking",
    createdAt: startedAt,
    updatedAt: mergedAt,
  });
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: runId,
    workItemId: itemId,
    attempt: 1,
    repository: target.repository,
    branch: "feature/afk-auditable",
    startedAt,
  });
  runs.update(runId, {
    result: "succeeded",
    costUsd: 0.8,
    activeMs: 20 * MINUTE_MS,
    humanCommitCount: 0,
    prNumber: PULL_REQUEST_NUMBER,
    prUrl: `https://github.com/${target.repository}/pull/${PULL_REQUEST_NUMBER}`,
    mergeCommitSha: "b".repeat(40),
    finishedAt: reviewedAt,
  });
  for (const [from, to, at, reason] of [
    ["running", "in_review", reviewedAt, "pr_created"],
    ["in_review", "merge_checking", mergedAt, "pr_merged"],
  ] as const) {
    db.insert(workItemStatusChanges)
      .values({
        workItemId: itemId,
        runId,
        fromStatus: from,
        toStatus: to,
        changedAt: at,
        reason,
        actor: "factory",
      })
      .run();
  }
  // マージのコミットの CI が通った記録で、項目を完了にする。サーバーが完了にするのと同じ書き方である。
  createSqlitePostMergeWatchStore(db).recordCi(
    runId,
    "passed",
    new Date(mergedAt.getTime() + 10 * MINUTE_MS),
  );
  return itemId;
}

/**
 * 見本の DB を、パスから開いて、監査を頼める項目を足す。サーバーが動いている間に呼んでよい(`seedAuditHistoryAt` と同じ)。
 *
 * @param databasePath 見本の DB のパス。
 * @param now 今の時刻。
 * @param target 項目を置くプロダクトと、PR のリポジトリ。
 * @returns 足した項目の ID。
 */
export function seedAuditableItemAt(
  databasePath: string,
  now: Date,
  target: AuditableTarget,
): string {
  const db = openDatabase(databasePath);
  try {
    db.run(sql`PRAGMA busy_timeout = 5000`);
    return seedAuditableItem(db, now, target);
  } finally {
    db.$client.close();
  }
}
