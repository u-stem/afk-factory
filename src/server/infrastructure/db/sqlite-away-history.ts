import { and, asc, desc, eq, gt, gte, inArray, lte, or } from "drizzle-orm";

import type { AwayHistory } from "@/server/application/ports/away-history";
import type { AwayStatusChange } from "@/server/domain/away";
import { isWorkItemStatus } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditProposals,
  runs,
  settingChanges,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";

/**
 * 状態の履歴の最大の ID を返す。履歴がなければ 0。
 *
 * 離席の始めと終わりの印に使う。AUTOINCREMENT なので、行を消しても ID は戻らない。
 *
 * @param source 接続か、トランザクション。
 */
export function maxStatusChangeIdIn(
  source: Pick<AppDatabase, "select">,
): number {
  const last = source
    .select({ id: workItemStatusChanges.id })
    .from(workItemStatusChanges)
    .orderBy(desc(workItemStatusChanges.id))
    .limit(1)
    .get();
  return last === undefined ? 0 : last.id;
}

/**
 * 自動進行の設定の履歴の、最新の行の ID を返す。行がなければ null。
 *
 * 離席が入れた自動進行を、終えるときに切に戻すかを決めるのに使う。
 *
 * @param source 接続か、トランザクション。
 */
export function latestAutoRunChangeIdIn(
  source: Pick<AppDatabase, "select">,
): number | null {
  const latest = source
    .select({ id: settingChanges.id })
    .from(settingChanges)
    .where(
      and(
        eq(settingChanges.scope, "factory"),
        eq(settingChanges.key, "autoRun"),
      ),
    )
    .orderBy(desc(settingChanges.id))
    .limit(1)
    .get();
  return latest === undefined ? null : latest.id;
}

/**
 * 離席の要約が読む、記録の読み出しを作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 状態の履歴と、実行の費用と、設定の履歴と、改善案の読み出し。
 */
export function createSqliteAwayHistory(db: AppDatabase): AwayHistory {
  return {
    maxStatusChangeId: () => maxStatusChangeIdIn(db),

    statusChanges(afterId, uptoId) {
      // 通し番号の範囲で読む。時刻の列には、索引がない。
      return db
        .select()
        .from(workItemStatusChanges)
        .where(
          and(
            gt(workItemStatusChanges.id, afterId),
            lte(workItemStatusChanges.id, uptoId),
          ),
        )
        .orderBy(asc(workItemStatusChanges.id))
        .all()
        .map((row): AwayStatusChange => {
          // 状態は、DB では検査しない文字列なので、読み戻すときに確かめる。
          if (
            !isWorkItemStatus(row.fromStatus) ||
            !isWorkItemStatus(row.toStatus)
          ) {
            throw new Error(
              `Invalid status change row ${row.id}: ${isWorkItemStatus(row.fromStatus) ? "toStatus" : "fromStatus"} invalid_value`,
            );
          }
          return {
            id: row.id,
            workItemId: row.workItemId,
            from: row.fromStatus,
            to: row.toStatus,
            changedAt: row.changedAt,
            reason: row.reason,
          };
        });
    },

    runCosts(since, runIds) {
      const rows = db
        .select({ id: runs.id, costUsd: runs.costUsd })
        .from(runs)
        .where(
          runIds.length === 0
            ? gte(runs.startedAt, since)
            : or(gte(runs.startedAt, since), inArray(runs.id, [...runIds])),
        )
        .all();
      return new Map(rows.map((row) => [row.id, row.costUsd] as const));
    },

    autoRunOffAt(since, until) {
      return db
        .select({
          changedAt: settingChanges.changedAt,
          after: settingChanges.after,
        })
        .from(settingChanges)
        .where(
          and(
            eq(settingChanges.scope, "factory"),
            eq(settingChanges.key, "autoRun"),
            gte(settingChanges.changedAt, since),
            lte(settingChanges.changedAt, until),
          ),
        )
        .orderBy(asc(settingChanges.changedAt), asc(settingChanges.id))
        .all()
        .filter((row) => row.after === "false")
        .map((row) => row.changedAt.getTime());
    },

    latestAutoRunChangeId: () => latestAutoRunChangeIdIn(db),

    openProposalCount(since, until) {
      return db
        .select({ number: auditProposals.number })
        .from(auditProposals)
        .where(
          and(
            eq(auditProposals.treatment, "open"),
            gte(auditProposals.createdAt, since),
            lte(auditProposals.createdAt, until),
          ),
        )
        .all().length;
    },
  };
}
