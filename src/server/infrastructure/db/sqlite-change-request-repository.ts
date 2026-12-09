import { and, asc, eq, isNull } from "drizzle-orm";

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
      if (row === undefined) return undefined;
      const { source } = row;
      // 出どころは DB では検査しない文字列なので、読み戻すときに確かめる。
      if (!isChangeRequestSource(source)) {
        throw new Error(
          `Invalid change request row ${row.id}: source invalid_value`,
        );
      }
      const request: ChangeRequest = { ...row, source };
      return request;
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
