import { and, asc, eq, isNull } from "drizzle-orm";

import type { ScheduledCheckRoundStore } from "@/server/application/ports/scheduled-check-round-store";
import { isOneOf } from "@/server/domain/is-one-of";
import {
  SCHEDULED_CHECK_BLOCKS,
  SCHEDULED_CHECK_OUTCOMES,
  type ScheduledCheckBlock,
  type ScheduledCheckProgress,
} from "@/server/domain/scheduled-check-round";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  products,
  repositories,
  scheduledCheckCleanups,
  scheduledChecks,
} from "@/server/infrastructure/db/schema";
import { restoreScheduledCheck } from "@/server/infrastructure/db/sqlite-scheduled-check-store";

type Row = typeof scheduledChecks.$inferSelect;

function restoreLast(row: Row): ScheduledCheckProgress["last"] {
  if (row.lastFinishedAt === null) return null;
  if (!isOneOf(SCHEDULED_CHECK_OUTCOMES, row.lastOutcome)) {
    throw new Error(`Invalid scheduled check row ${row.id}: last_outcome`);
  }
  return { finishedAt: row.lastFinishedAt, outcome: row.lastOutcome };
}

function restoreBlock(
  row: Row,
): { readonly reason: ScheduledCheckBlock; readonly since: Date } | null {
  if (row.blockedBy === null) return null;
  if (
    !isOneOf(SCHEDULED_CHECK_BLOCKS, row.blockedBy) ||
    row.blockedSince === null
  ) {
    throw new Error(`Invalid scheduled check row ${row.id}: blocked_by`);
  }
  return { reason: row.blockedBy, since: row.blockedSince };
}

function activityOf(row: Row): ScheduledCheckProgress["activity"] {
  if (row.runningSince !== null) return "running";
  return row.requestedAt === null ? null : "requested";
}

/**
 * SQLite に保存する `ScheduledCheckRoundStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 定期の確認を流した様子の保存先。
 */
export function createSqliteScheduledCheckRoundStore(
  db: AppDatabase,
): ScheduledCheckRoundStore {
  const enabled = eq(scheduledChecks.enabled, true);
  const ofAttempt = (attemptId: string) =>
    eq(scheduledChecks.runningAttemptId, attemptId);

  return {
    listProgress(productId) {
      const rows = db
        .select()
        .from(scheduledChecks)
        .where(eq(scheduledChecks.productId, productId))
        .all();
      return new Map(
        rows.map((row) => [
          row.id,
          {
            nextDueAt: row.nextDueAt,
            activity: activityOf(row),
            last: restoreLast(row),
          },
        ]),
      );
    },

    listActive() {
      return db
        .select({ check: scheduledChecks, repository: repositories.fullName })
        .from(scheduledChecks)
        .innerJoin(
          repositories,
          eq(repositories.id, scheduledChecks.repositoryId),
        )
        .innerJoin(products, eq(products.id, scheduledChecks.productId))
        .where(and(enabled, isNull(products.deletedAt)))
        .orderBy(asc(scheduledChecks.id))
        .all()
        .map(({ check, repository }) => {
          const { enabled: _enabled, ...setting } =
            restoreScheduledCheck(check);
          return {
            ...setting,
            productId: check.productId,
            repository,
            nextDueAt: check.nextDueAt,
            requestedAt: check.requestedAt,
            retryAt: check.retryAt,
            attemptId: check.runningAttemptId,
            interruptions: check.interruptions,
            block: restoreBlock(check),
          };
        });
    },

    listAttempts() {
      // 流し方は数件なので、すべて読んで選ぶ。
      const attempts = db
        .select({ check: scheduledChecks, repository: repositories.fullName })
        .from(scheduledChecks)
        .innerJoin(
          repositories,
          eq(repositories.id, scheduledChecks.repositoryId),
        )
        .orderBy(asc(scheduledChecks.id))
        .all()
        .flatMap(({ check, repository }) =>
          check.runningAttemptId === null
            ? []
            : [
                {
                  id: check.runningAttemptId,
                  repository,
                  running: check.runningSince !== null,
                  interruptions: check.interruptions,
                },
              ],
        );
      // 行の消えた回は、結果を書く先がないので、残っているのは片付けだけである。
      const handedOver = db
        .select()
        .from(scheduledCheckCleanups)
        .orderBy(asc(scheduledCheckCleanups.attemptId))
        .all()
        .map(({ attemptId, repository }) => ({
          id: attemptId,
          repository,
          running: false,
          interruptions: 0,
        }));
      return [...attempts, ...handedOver];
    },

    request(checkId, at) {
      db.update(scheduledChecks)
        .set({ requestedAt: at })
        .where(
          and(
            eq(scheduledChecks.id, checkId),
            enabled,
            isNull(scheduledChecks.runningSince),
          ),
        )
        .run();
    },

    begin(checkId, attempt) {
      db.update(scheduledChecks)
        .set({
          runningAttemptId: attempt.id,
          runningSince: attempt.at,
          nextDueAt: attempt.nextDueAt,
          requestedAt: null,
          retryAt: null,
        })
        .where(
          and(
            eq(scheduledChecks.id, checkId),
            enabled,
            isNull(scheduledChecks.runningAttemptId),
          ),
        )
        .run();
    },

    findAttemptSetting(attemptId) {
      // プロダクトを消すと、同じトランザクションで切になるので、入かだけを見る。
      const row = db
        .select()
        .from(scheduledChecks)
        .where(and(ofAttempt(attemptId), enabled))
        .get();
      return row === undefined ? undefined : restoreScheduledCheck(row);
    },

    settle(attemptId, result) {
      db.transaction(
        (tx) => {
          const row = tx
            .select({ enabled: scheduledChecks.enabled })
            .from(scheduledChecks)
            .where(ofAttempt(attemptId))
            .get();
          if (row === undefined) return;
          tx.update(scheduledChecks)
            .set({
              runningSince: null,
              ...(result === null
                ? { interruptions: 0 }
                : {
                    lastFinishedAt: result.finishedAt,
                    lastOutcome: result.outcome,
                    retryAt: row.enabled ? result.retryAt : null,
                    interruptions: row.enabled ? result.interruptions : 0,
                  }),
            })
            .where(ofAttempt(attemptId))
            .run();
        },
        { behavior: "immediate" },
      );
    },

    release(attemptId) {
      // 片付ける間に行が消えることがあるので、両方から消す。
      db.transaction(
        (tx) => {
          tx.update(scheduledChecks)
            .set({ runningAttemptId: null })
            .where(ofAttempt(attemptId))
            .run();
          tx.delete(scheduledCheckCleanups)
            .where(eq(scheduledCheckCleanups.attemptId, attemptId))
            .run();
        },
        { behavior: "immediate" },
      );
    },

    setBlock(checkId, reason, at) {
      db.transaction(
        (tx) => {
          const row = tx
            .select({ blockedBy: scheduledChecks.blockedBy })
            .from(scheduledChecks)
            .where(and(eq(scheduledChecks.id, checkId), enabled))
            .get();
          if (row === undefined || row.blockedBy === reason) return;
          tx.update(scheduledChecks)
            .set({
              blockedBy: reason,
              blockedSince: reason === null ? null : at,
            })
            .where(eq(scheduledChecks.id, checkId))
            .run();
        },
        { behavior: "immediate" },
      );
    },
  };
}
