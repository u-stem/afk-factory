import {
  and,
  asc,
  eq,
  exists,
  inArray,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";

import type { Clock } from "@/server/application/ports/clock";
import type { ScheduledCheckStore } from "@/server/application/ports/scheduled-check-store";
import { isSameRepository } from "@/server/domain/repository-identity";
import {
  restoreSchedule,
  scheduledCheckHistoryValue,
  type ScheduledCheckSetting,
  toScheduleColumns,
} from "@/server/domain/scheduled-check";
import { NO_STREAKS } from "@/server/domain/scheduled-check-round";
import type {
  RepositoryChangeKey,
  SettingChangeEntry,
} from "@/server/domain/setting-change";
import type { WorkItemStatus } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  products,
  repositories,
  scheduledCheckCleanups,
  scheduledCheckProblems,
  scheduledChecks,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import {
  removeResultsOfRepositories,
  unlinkResultsOfItems,
} from "@/server/infrastructure/db/sqlite-scheduled-check-results";
import { recordSettingChange } from "@/server/infrastructure/db/sqlite-setting-change-repository";

type Row = typeof scheduledChecks.$inferSelect;
type Writer = Pick<AppDatabase, "select" | "insert" | "update" | "delete">;

/** 履歴に書く、変えた時刻と入口。 */
type ChangeOrigin = { readonly at: Date; readonly entry: SettingChangeEntry };

/**
 * 保存した行から、人が決めた流し方を読み戻す。
 *
 * @param row `scheduled_checks` の行。
 * @returns 流し方。間隔と時刻が正しくなければ、行の ID を付けた例外を投げる。
 */
export function restoreScheduledCheck(row: Row): ScheduledCheckSetting {
  const schedule = restoreSchedule(row);
  if (schedule === undefined) {
    throw new Error(`Invalid scheduled check row ${row.id}: schedule`);
  }
  return {
    id: row.id,
    repositoryId: row.repositoryId,
    name: row.name,
    enabled: row.enabled,
    approvedCommand: row.approvedCommand,
    schedule,
    passGhLogin: row.passGhLogin,
  };
}

// 切にするときに、流す側の列から消すもの。残すと、入れ直したとたんに、前の頼みと流し直しで流れるため。
const SWITCHED_OFF = {
  nextDueAt: null,
  requestedAt: null,
  retryAt: null,
  ...NO_STREAKS,
  blockedBy: null,
  blockedSince: null,
} as const;

// 切にするときの、結果の行への結び。待っていた流し直しは消えるので、次の結果が、前の予定の行を書き換えないよう外す。
// 流している間は残す。その回の結果を、`settle` が同じ行に書いてから外す。
const OPEN_RESULT_WHEN_OFF = sql`CASE WHEN ${scheduledChecks.runningSince} IS NOT NULL THEN ${scheduledChecks.openResultId} END`;

function recordChange(
  tx: Writer,
  repository: { readonly id: string; readonly fullName: string },
  before: ScheduledCheckSetting | null,
  after: ScheduledCheckSetting | null,
  { at, entry }: ChangeOrigin,
): void {
  const key: RepositoryChangeKey = "scheduledCheck";
  recordSettingChange(tx, {
    scope: "repository",
    targetId: repository.id,
    targetLabel: repository.fullName,
    key,
    before: before && scheduledCheckHistoryValue(before),
    after: after && scheduledCheckHistoryValue(after),
    changedAt: at,
    entry,
  });
}

// 消す行の回が、フォルダを残していれば、片付けを引き継ぐ。回の ID は、消す行だけが持つため。
function handOverCleanup(tx: Writer, row: Row, repository: string): void {
  if (row.runningAttemptId === null) return;
  tx.insert(scheduledCheckCleanups)
    .values({ attemptId: row.runningAttemptId, repository })
    .run();
}

/**
 * リポジトリの行を消す前に、その行の定期の確認の流し方と、見つけた問題と、結果を消し、流し方の履歴に足す。
 *
 * 外部キーが、どれかの残るリポジトリの削除を止めるため、行を消すのと同じトランザクションで、先に呼ぶ。
 *
 * @param tx トランザクション。
 * @param repositoryIds 消すリポジトリの行の ID。
 * @param origin 履歴に書く、変えた時刻と入口。
 */
export function removeChecksOfRepositories(
  tx: Writer,
  repositoryIds: readonly string[],
  origin: ChangeOrigin,
): void {
  const ofRepositories = inArray(scheduledChecks.repositoryId, [
    ...repositoryIds,
  ]);
  const rows = tx
    .select({ check: scheduledChecks, fullName: repositories.fullName })
    .from(scheduledChecks)
    .innerJoin(repositories, eq(repositories.id, scheduledChecks.repositoryId))
    .where(ofRepositories)
    .orderBy(asc(scheduledChecks.id))
    .all();
  tx.delete(scheduledChecks).where(ofRepositories).run();
  tx.delete(scheduledCheckProblems)
    .where(inArray(scheduledCheckProblems.repositoryId, [...repositoryIds]))
    .run();
  removeResultsOfRepositories(tx, repositoryIds);
  for (const { check, fullName } of rows) {
    const repository = { id: check.repositoryId, fullName };
    handOverCleanup(tx, check, fullName);
    recordChange(tx, repository, restoreScheduledCheck(check), null, origin);
  }
}

const DONE: WorkItemStatus = "done";
const NO_CHANGE: StatusChangeReason = "no_change_needed";

/**
 * 終わったタスクのうち、人が問題を見送ったものの条件。直して完了したものだけが、当たらない。
 *
 * 見送ったのは、中止したタスクと、変更不要で完了にしたタスクである。
 * 終わっていないタスクも当たる。終わる前に削除したタスクは、見送ったものとして扱うため。生きているタスクは、呼ぶ側が先に除く。
 */
export const DECLINED = or(
  ne(workItems.status, DONE),
  // 完了の理由は、最後の移り変わりにある。
  sql`(SELECT ${workItemStatusChanges.reason} FROM ${workItemStatusChanges} WHERE ${workItemStatusChanges.workItemId} = ${workItems.id} ORDER BY ${workItemStatusChanges.id} DESC LIMIT 1) = ${NO_CHANGE}`,
);

/**
 * タスクを完全に消す前に、定期の確認が見つけた問題と、結果の、タスクへの結びを外す。
 *
 * 結果は、どれも行を残す。タスクが消えても、読めるようにするため。
 * 問題は、人が見送ったものだけ、タスクを消した後も同じ問題を足さないよう、行を残す。ほかの行は消す。
 * 完了の理由を状態の履歴から読むので、履歴を消す前に、同じトランザクションで呼ぶ。
 *
 * @param tx トランザクション。
 * @param itemIds 消すタスクの ID。
 */
export function detachChecksOfItems(
  tx: Writer,
  itemIds: readonly string[],
): void {
  const ofItems = inArray(scheduledCheckProblems.workItemId, [...itemIds]);
  const declined = tx
    .select({ id: workItems.id })
    .from(workItems)
    .where(DECLINED);
  tx.update(scheduledCheckProblems)
    .set({ workItemId: null })
    .where(and(ofItems, inArray(scheduledCheckProblems.workItemId, declined)))
    .run();
  tx.delete(scheduledCheckProblems).where(ofItems).run();
  unlinkResultsOfItems(tx, itemIds);
}

/**
 * プロダクトに削除の印を付けるときに、その定期の確認を切にし、履歴に足す。
 *
 * 元に戻しても、人が入れ直すまで流れないようにするため。
 *
 * @param tx トランザクション。
 * @param productId 消すプロダクトの ID。
 * @param origin 履歴に書く、変えた時刻と入口。
 */
export function switchOffChecksOfProduct(
  tx: Writer,
  productId: string,
  origin: ChangeOrigin,
): void {
  const running = and(
    eq(scheduledChecks.productId, productId),
    eq(scheduledChecks.enabled, true),
  );
  const rows = tx
    .select({ check: scheduledChecks, fullName: repositories.fullName })
    .from(scheduledChecks)
    .innerJoin(repositories, eq(repositories.id, scheduledChecks.repositoryId))
    .where(running)
    .orderBy(asc(scheduledChecks.id))
    .all();
  tx.update(scheduledChecks)
    .set({
      enabled: false,
      ...SWITCHED_OFF,
      openResultId: OPEN_RESULT_WHEN_OFF,
    })
    .where(running)
    .run();
  for (const { check, fullName } of rows) {
    const before = restoreScheduledCheck(check);
    const repository = { id: check.repositoryId, fullName };
    const after = { ...before, enabled: false };
    recordChange(tx, repository, before, after, origin);
  }
}

/**
 * SQLite に保存する `ScheduledCheckStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @param options 履歴に書く時刻の時計(`clock`)と、書き込みの入口(`entry`)。
 * @returns 定期の確認の流し方の保存先。
 */
export function createSqliteScheduledCheckStore(
  db: AppDatabase,
  options: { readonly clock: Clock; readonly entry: SettingChangeEntry },
): ScheduledCheckStore {
  const { clock, entry } = options;

  function aliveRepository(
    tx: Pick<AppDatabase, "select">,
    productId: string,
    repositoryId: string,
  ) {
    return tx
      .select({
        id: repositories.id,
        fullName: repositories.fullName,
        githubId: repositories.githubId,
      })
      .from(repositories)
      .innerJoin(products, eq(products.id, repositories.productId))
      .where(
        and(
          eq(repositories.id, repositoryId),
          eq(products.id, productId),
          isNull(products.deletedAt),
        ),
      )
      .get();
  }

  // 同じ名前の流す設定を持つ、生きているほかの行のリポジトリ。同じリポジトリかは、ID と名前の2通りで見分けるので、DB の制約にしない。
  function enabledElsewhere(
    tx: Pick<AppDatabase, "select">,
    repositoryId: string,
    name: string,
  ) {
    return tx
      .select({
        fullName: repositories.fullName,
        githubId: repositories.githubId,
      })
      .from(scheduledChecks)
      .innerJoin(
        repositories,
        eq(repositories.id, scheduledChecks.repositoryId),
      )
      .innerJoin(products, eq(products.id, scheduledChecks.productId))
      .where(
        and(
          eq(scheduledChecks.name, name),
          eq(scheduledChecks.enabled, true),
          ne(scheduledChecks.repositoryId, repositoryId),
          isNull(products.deletedAt),
        ),
      )
      .all();
  }

  return {
    list(productId) {
      return db
        .select()
        .from(scheduledChecks)
        .where(
          and(
            eq(scheduledChecks.productId, productId),
            exists(
              db
                .select({ id: products.id })
                .from(products)
                .where(
                  and(eq(products.id, productId), isNull(products.deletedAt)),
                ),
            ),
          ),
        )
        .orderBy(asc(scheduledChecks.id))
        .all()
        .map(restoreScheduledCheck);
    },

    save({ productId, nextDueAt, ...write }) {
      // ほかのプロダクトを確かめてから書くまでの間に、別の書き込みが入らないよう、IMMEDIATE で始める。
      return db.transaction(
        (tx): "saved" | "repository_not_found" | "scheduled_elsewhere" => {
          const repository = aliveRepository(tx, productId, write.repositoryId);
          if (repository === undefined) return "repository_not_found";
          if (
            write.enabled &&
            enabledElsewhere(tx, repository.id, write.name).some((other) =>
              isSameRepository(other, repository),
            )
          ) {
            return "scheduled_elsewhere";
          }
          const row = tx
            .select()
            .from(scheduledChecks)
            .where(
              and(
                eq(scheduledChecks.repositoryId, repository.id),
                eq(scheduledChecks.name, write.name),
              ),
            )
            .get();
          const before = row === undefined ? null : restoreScheduledCheck(row);
          const after = { ...write, id: before?.id ?? write.id };
          const values = {
            enabled: after.enabled,
            approvedCommand: after.approvedCommand,
            ...toScheduleColumns(after.schedule),
            passGhLogin: after.passGhLogin,
            // 流す設定は、保存の前に、今のファイルのコマンドと同じだと確かめてある。
            // 流した結果で決まった理由(`cannot_run` など)と、続いた回数も消す。人が見て決め直した後にまた続けば、改めて知らせるため。
            ...(after.enabled
              ? {
                  ...NO_STREAKS,
                  nextDueAt,
                  blockedBy: null,
                  blockedSince: null,
                }
              : { ...SWITCHED_OFF, nextDueAt }),
          };
          tx.insert(scheduledChecks)
            .values({
              id: after.id,
              productId,
              repositoryId: repository.id,
              name: after.name,
              ...values,
            })
            .onConflictDoUpdate({
              target: scheduledChecks.id,
              // 入の保存では、結果の行への結びに触れない。待っている流し直しが残り、同じ予定が続くため。
              set: after.enabled
                ? values
                : { ...values, openResultId: OPEN_RESULT_WHEN_OFF },
            })
            .run();
          if (!Bun.deepEquals(before, after)) {
            const origin = { at: clock.now(), entry };
            recordChange(tx, repository, before, after, origin);
          }
          return "saved";
        },
        { behavior: "immediate" },
      );
    },

    remove(productId, checkId) {
      return db.transaction(
        (tx) => {
          const row = tx
            .select()
            .from(scheduledChecks)
            .where(
              and(
                eq(scheduledChecks.id, checkId),
                eq(scheduledChecks.productId, productId),
              ),
            )
            .get();
          if (row === undefined) return false;
          const repository = aliveRepository(tx, productId, row.repositoryId);
          if (repository === undefined) return false;
          tx.delete(scheduledChecks)
            .where(eq(scheduledChecks.id, checkId))
            .run();
          handOverCleanup(tx, row, repository.fullName);
          const origin = { at: clock.now(), entry };
          recordChange(
            tx,
            repository,
            restoreScheduledCheck(row),
            null,
            origin,
          );
          return true;
        },
        { behavior: "immediate" },
      );
    },
  };
}
