import { and, desc, eq, inArray, ne, type SQL } from "drizzle-orm";

import type {
  CiRepair,
  CiRepairRead,
  CiRepairStore,
} from "@/server/application/ports/ci-repair-store";
import {
  type CiRepairState,
  isCiFailureCause,
  isCiRepairReason,
  isCiRepairState,
} from "@/server/domain/ci-repair";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { ciRepairs } from "@/server/infrastructure/db/schema";

const DETECTED: CiRepairState = "detected";
const RECOVERED: CiRepairState = "recovered";
const SUPERSEDED: CiRepairState = "superseded";
const GAVE_UP: CiRepairState = "gave_up";
// 同じ先頭の CI が通るか、先頭が替われば、終わる状態。`fixing` は、修正の実行の結果から決めるので、入れない。
const ENDED_BY_HEAD: readonly CiRepairState[] = [DETECTED, "rerun", GAVE_UP];

function invalidRow(id: string, field: string): CiRepairRead {
  return {
    kind: "invalid",
    error: new Error(`Invalid CI repair row ${id}: ${field} invalid_value`),
  };
}

function toRead(row: typeof ciRepairs.$inferSelect): CiRepairRead {
  const { id, state, cause, reason } = row;
  if (!isCiRepairState(state)) return invalidRow(id, "state");
  if (cause !== null && !isCiFailureCause(cause)) {
    return invalidRow(id, "cause");
  }
  if (reason !== null && !isCiRepairReason(reason)) {
    return invalidRow(id, "reason");
  }
  const repair: CiRepair = {
    id,
    workItemId: row.workItemId,
    originRunId: row.originRunId,
    headSha: row.headSha,
    state,
    cause,
    reason,
    detectedAt: row.detectedAt,
    diagnosedAt: row.diagnosedAt,
    finishedAt: row.finishedAt,
  };
  return { kind: "repair", repair };
}

/**
 * SQLite に保存する `CiRepairStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 */
export function createSqliteCiRepairStore(db: AppDatabase): CiRepairStore {
  const end = (
    originRunId: string,
    head: SQL,
    state: CiRepairState,
    at: Date,
  ) => {
    db.update(ciRepairs)
      .set({ state, finishedAt: at })
      .where(
        and(
          eq(ciRepairs.originRunId, originRunId),
          head,
          inArray(ciRepairs.state, [...ENDED_BY_HEAD]),
        ),
      )
      .run();
  };
  return {
    recordFailed({ id, workItemId, originRunId, headSha, at }) {
      db.insert(ciRepairs)
        .values({
          id,
          workItemId,
          originRunId,
          headSha,
          state: DETECTED,
          detectedAt: at,
        })
        .onConflictDoUpdate({
          target: [ciRepairs.originRunId, ciRepairs.headSha],
          set: {
            state: DETECTED,
            cause: null,
            reason: null,
            detectedAt: at,
            diagnosedAt: null,
            finishedAt: null,
          },
          setWhere: inArray(ciRepairs.state, [RECOVERED, SUPERSEDED]),
        })
        .run();
    },
    recordRecovered({ originRunId, headSha, at }) {
      end(originRunId, eq(ciRepairs.headSha, headSha), RECOVERED, at);
    },
    supersedeOthers({ originRunId, headSha, at }) {
      end(originRunId, ne(ciRepairs.headSha, headSha), SUPERSEDED, at);
    },
    hold(id, reason) {
      db.update(ciRepairs)
        .set({ reason })
        .where(and(eq(ciRepairs.id, id), eq(ciRepairs.state, DETECTED)))
        .run();
    },
    giveUp(id, { cause, reason, at }) {
      const changed = db
        .update(ciRepairs)
        .set({
          state: GAVE_UP,
          cause,
          reason,
          diagnosedAt: at,
          finishedAt: at,
        })
        .where(and(eq(ciRepairs.id, id), eq(ciRepairs.state, DETECTED)))
        .returning({ id: ciRepairs.id })
        .all();
      return changed.length > 0;
    },
    listByOrigin: (originRunId) =>
      db
        .select()
        .from(ciRepairs)
        .where(eq(ciRepairs.originRunId, originRunId))
        .orderBy(desc(ciRepairs.detectedAt), desc(ciRepairs.id))
        .all()
        .map(toRead),
  };
}
