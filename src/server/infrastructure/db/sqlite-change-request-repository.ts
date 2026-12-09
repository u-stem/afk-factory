import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";

import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import {
  type ChangeRequest,
  isChangeRequestSource,
} from "@/server/domain/change-request";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { changeRequests } from "@/server/infrastructure/db/schema";

// 実行を始めていなくて、取り下げてもいない依頼。
const QUEUED = [
  isNull(changeRequests.runId),
  isNull(changeRequests.withdrawnAt),
];

// 出どころは DB では検査しない文字列なので、読み戻すときに確かめる。
function toChangeRequest(row: {
  readonly id: string;
  readonly workItemId: string;
  readonly originRunId: string;
  readonly source: string;
  readonly content: string;
  readonly requestedAt: Date;
  readonly runId: string | null;
  readonly withdrawnAt: Date | null;
}): ChangeRequest {
  const { source } = row;
  if (!isChangeRequestSource(source)) {
    throw new Error(
      `Invalid change request row ${row.id}: source invalid_value`,
    );
  }
  return { ...row, source };
}

/**
 * SQLite に保存する `ChangeRequestRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 修正依頼の保存先。
 */
export function createSqliteChangeRequestRepository(
  db: AppDatabase,
): ChangeRequestRepository {
  return {
    add(request) {
      db.insert(changeRequests)
        .values({ ...request, runId: null, withdrawnAt: null })
        .run();
    },

    findQueued(workItemId) {
      const row = db
        .select()
        .from(changeRequests)
        .where(and(eq(changeRequests.workItemId, workItemId), ...QUEUED))
        .orderBy(asc(changeRequests.requestedAt), asc(changeRequests.id))
        .get();
      return row === undefined ? undefined : toChangeRequest(row);
    },

    findByRunId(runId) {
      const row = db
        .select()
        .from(changeRequests)
        .where(eq(changeRequests.runId, runId))
        .get();
      return row === undefined ? undefined : toChangeRequest(row);
    },

    listQueued() {
      return db
        .select()
        .from(changeRequests)
        .where(and(...QUEUED))
        .orderBy(asc(changeRequests.requestedAt), asc(changeRequests.id))
        .all()
        .map(toChangeRequest);
    },

    listStartedByWorkItem(workItemId) {
      return db
        .select()
        .from(changeRequests)
        .where(
          and(
            eq(changeRequests.workItemId, workItemId),
            isNotNull(changeRequests.runId),
          ),
        )
        .orderBy(desc(changeRequests.requestedAt), desc(changeRequests.id))
        .all()
        .map(toChangeRequest);
    },

    withdrawQueued(workItemId, at) {
      return (
        db
          .update(changeRequests)
          .set({ withdrawnAt: at })
          .where(and(eq(changeRequests.workItemId, workItemId), ...QUEUED))
          .returning({ id: changeRequests.id })
          .all().length > 0
      );
    },
  };
}
