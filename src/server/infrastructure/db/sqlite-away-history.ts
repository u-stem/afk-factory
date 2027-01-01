import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  or,
} from "drizzle-orm";

import type {
  AwayHistory,
  AwayItem,
} from "@/server/application/ports/away-history";
import type { AwayStatusChange } from "@/server/domain/away";
import { isOneOf } from "@/server/domain/is-one-of";
import {
  SCHEDULED_CHECK_OUTCOMES,
  type ScheduledCheckOutcome,
} from "@/server/domain/scheduled-check-round";
import {
  isWorkItemKind,
  isWorkItemStatus,
  type WorkItemSource,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditProposals,
  runs,
  scheduledCheckResults,
  settingChanges,
  workItems,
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

// 1回の問い合わせに渡す ID の数。SQLite の変数の上限を超えないようにする。
const ID_CHUNK = 500;

// 監査が見つけた不具合から足したタスクの入口。値は domain が決める(`WORK_ITEM_SOURCES`)。
const AUDIT_DEFECT: WorkItemSource = "audit_defect";

/**
 * 離席の要約が読む、記録の読み出しを作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @param options `onUnreadable` は、読めない行を飛ばしたときに呼ぶ。行の ID と列の名前だけの文を渡す(値は入れない)。
 * @returns 状態の履歴と、タスクと、実行の費用と、設定の履歴と、提案と、点検の結果の読み出し。
 */
export function createSqliteAwayHistory(
  db: AppDatabase,
  options: { readonly onUnreadable: (message: string) => void },
): AwayHistory {
  // ID を区切って読む。
  function readItems(ids: readonly string[]) {
    const rows: (typeof workItems.$inferSelect)[] = [];
    for (let index = 0; index < ids.length; index += ID_CHUNK) {
      rows.push(
        ...db
          .select()
          .from(workItems)
          .where(
            and(
              inArray(workItems.id, ids.slice(index, index + ID_CHUNK)),
              isNull(workItems.deletedAt),
            ),
          )
          .all(),
      );
    }
    return rows;
  }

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
        .flatMap((row): AwayStatusChange[] => {
          // 状態は、DB では検査しない文字列なので、読み戻すときに確かめる。
          if (
            !isWorkItemStatus(row.fromStatus) ||
            !isWorkItemStatus(row.toStatus)
          ) {
            options.onUnreadable(
              `Skipped status change row ${row.id}: ${isWorkItemStatus(row.fromStatus) ? "toStatus" : "fromStatus"} invalid_value`,
            );
            return [];
          }
          return [
            {
              id: row.id,
              workItemId: row.workItemId,
              from: row.fromStatus,
              to: row.toStatus,
              changedAt: row.changedAt,
              reason: row.reason,
            },
          ];
        });
    },

    liveStatuses(ids) {
      const found = new Map<string, WorkItemStatus>();
      for (let index = 0; index < ids.length; index += ID_CHUNK) {
        const rows = db
          .select({ id: workItems.id, status: workItems.status })
          .from(workItems)
          .where(
            and(
              inArray(workItems.id, ids.slice(index, index + ID_CHUNK)),
              isNull(workItems.deletedAt),
            ),
          )
          .all();
        for (const row of rows) {
          if (isWorkItemStatus(row.status)) {
            found.set(row.id, row.status);
          } else {
            options.onUnreadable(
              `Skipped work item row ${row.id}: status invalid_value`,
            );
          }
        }
      }
      return found;
    },

    liveItems(ids) {
      const found = new Map<string, AwayItem>();
      for (const row of readItems(ids)) {
        if (!isWorkItemStatus(row.status) || !isWorkItemKind(row.kind)) {
          options.onUnreadable(
            `Skipped work item row ${row.id}: ${isWorkItemStatus(row.status) ? "kind" : "status"} invalid_value`,
          );
          continue;
        }
        found.set(row.id, {
          id: row.id,
          number: row.number,
          title: row.title,
          kind: row.kind,
          status: row.status,
          productId: row.productId,
        });
      }
      return found;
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

    defectItemCount(since, until) {
      return db
        .select({ id: workItems.id })
        .from(workItems)
        .where(
          and(
            eq(workItems.source, AUDIT_DEFECT),
            isNull(workItems.deletedAt),
            gte(workItems.createdAt, since),
            lte(workItems.createdAt, until),
          ),
        )
        .all().length;
    },

    scheduledCheckOutcomes(since, until) {
      const { id, outcome, finishedAt } = scheduledCheckResults;
      return db
        .select({ id, outcome })
        .from(scheduledCheckResults)
        .where(and(gte(finishedAt, since), lte(finishedAt, until)))
        .all()
        .flatMap((row): ScheduledCheckOutcome[] => {
          if (isOneOf(SCHEDULED_CHECK_OUTCOMES, row.outcome)) {
            return [row.outcome];
          }
          options.onUnreadable(
            `Skipped scheduled check result row ${row.id}: outcome invalid_value`,
          );
          return [];
        });
    },
  };
}
