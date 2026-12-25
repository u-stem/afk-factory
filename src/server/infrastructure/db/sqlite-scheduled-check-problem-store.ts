import { and, eq, isNull, or } from "drizzle-orm";

import type { ScheduledCheckProblemStore } from "@/server/application/ports/scheduled-check-problem-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  scheduledCheckProblems,
  scheduledChecks,
  workItems,
} from "@/server/infrastructure/db/schema";
import { DECLINED } from "@/server/infrastructure/db/sqlite-scheduled-check-store";
import {
  ALIVE,
  insertWorkItem,
  UNFINISHED,
} from "@/server/infrastructure/db/sqlite-work-item-repository";

type Registration = Parameters<ScheduledCheckProblemStore["hasOpenItem"]>[0];

function ofRegistration({ repositoryId, name }: Registration) {
  return and(
    eq(scheduledCheckProblems.repositoryId, repositoryId),
    eq(scheduledCheckProblems.name, name),
  );
}

function hasOpenItem(
  tx: Pick<AppDatabase, "select">,
  registration: Registration,
): boolean {
  return (
    tx
      .select({ id: workItems.id })
      .from(scheduledCheckProblems)
      .innerJoin(workItems, eq(workItems.id, scheduledCheckProblems.workItemId))
      .where(and(ofRegistration(registration), ALIVE, UNFINISHED))
      .limit(1)
      .get() !== undefined
  );
}

// 同じ問題を、人が見送っているか。終わっていない項目がないことを、先に確かめてから呼ぶ。
function isDeclined(
  tx: Pick<AppDatabase, "select">,
  registration: Registration,
  fingerprint: string,
): boolean {
  return (
    tx
      .select({ id: scheduledCheckProblems.id })
      .from(scheduledCheckProblems)
      .leftJoin(workItems, eq(workItems.id, scheduledCheckProblems.workItemId))
      .where(
        and(
          ofRegistration(registration),
          eq(scheduledCheckProblems.fingerprint, fingerprint),
          isNull(scheduledCheckProblems.resolvedAt),
          // 項目を完全に消した後に残る行は、見送った問題だけである(`detachProblemsOfItems`)。
          or(isNull(scheduledCheckProblems.workItemId), DECLINED),
        ),
      )
      .limit(1)
      .get() !== undefined
  );
}

/**
 * SQLite に保存する `ScheduledCheckProblemStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 定期の確認が見つけた問題の保存先。
 */
export function createSqliteScheduledCheckProblemStore(
  db: AppDatabase,
): ScheduledCheckProblemStore {
  return {
    hasOpenItem: (registration) => hasOpenItem(db, registration),

    add({ id, attemptId, command, comparable, item }) {
      return db.transaction(
        (tx) => {
          const check = tx
            .select({
              repositoryId: scheduledChecks.repositoryId,
              name: scheduledChecks.name,
            })
            .from(scheduledChecks)
            .where(
              and(
                eq(scheduledChecks.runningAttemptId, attemptId),
                eq(scheduledChecks.enabled, true),
                eq(scheduledChecks.approvedCommand, command),
              ),
            )
            .get();
          if (check === undefined) return "skipped";
          if (hasOpenItem(tx, check)) return "previous_open";
          const fingerprint = new Bun.CryptoHasher("sha256")
            .update(comparable)
            .digest("hex");
          if (isDeclined(tx, check, fingerprint)) return "same_as_declined";
          insertWorkItem(tx, item);
          tx.insert(scheduledCheckProblems)
            .values({
              id,
              ...check,
              workItemId: item.id,
              fingerprint,
              addedAt: item.createdAt,
            })
            .run();
          return "item_added";
        },
        { behavior: "immediate" },
      );
    },

    resolve(registration, at) {
      db.update(scheduledCheckProblems)
        .set({ resolvedAt: at })
        .where(
          and(
            ofRegistration(registration),
            isNull(scheduledCheckProblems.resolvedAt),
          ),
        )
        .run();
    },
  };
}
