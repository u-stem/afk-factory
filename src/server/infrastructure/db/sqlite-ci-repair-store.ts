import { and, desc, eq, inArray, isNull, lt, ne, type SQL } from "drizzle-orm";
import { z } from "zod";

import type {
  CiRepair,
  CiRepairRead,
  CiRepairStore,
} from "@/server/application/ports/ci-repair-store";
import {
  type CiRepairState,
  type CiRerun,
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
const RERUN: CiRepairState = "rerun";
// 同じ先頭の CI が通るか、先頭が替われば、終わる状態。`fixing` は、修正の実行の結果から決めるので、入れない。
const ENDED_BY_HEAD: readonly CiRepairState[] = [DETECTED, RERUN, GAVE_UP];
// 原因を分ける前の値。流し直した記録は、含めない。
const UNDIVIDED = {
  cause: null,
  reason: null,
  diagnosedAt: null,
  finishedAt: null,
} as const;

function invalidRow(id: string, field: string): CiRepairRead {
  return {
    kind: "invalid",
    error: new Error(`Invalid CI repair row ${id}: ${field} invalid_value`),
  };
}

const jobIdsSchema = z.array(z.number().int().positive()).min(1);

// 流し直した記録。流し直していなければ null。片方の列だけがあるか、形が正しくなければ undefined。
function rerunOf({
  rerunJobIds,
  rerunAt,
}: typeof ciRepairs.$inferSelect): CiRerun | null | undefined {
  if (rerunJobIds === null && rerunAt === null) return null;
  if (rerunJobIds === null || rerunAt === null) return undefined;
  try {
    const jobIds = jobIdsSchema.safeParse(JSON.parse(rerunJobIds));
    return jobIds.success ? { jobIds: jobIds.data, at: rerunAt } : undefined;
  } catch {
    return undefined;
  }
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
  const rerun = rerunOf(row);
  if (rerun === undefined || (state === RERUN && rerun === null)) {
    return invalidRow(id, "rerun");
  }
  const repair: CiRepair = {
    id,
    workItemId: row.workItemId,
    originRunId: row.originRunId,
    headSha: row.headSha,
    state,
    cause,
    reason,
    rerun,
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
    recordFailed({ id, workItemId, originRunId, headSha, at, failedAt }) {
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
            ...UNDIVIDED,
            state: DETECTED,
            detectedAt: at,
          },
          setWhere: inArray(ciRepairs.state, [RECOVERED, SUPERSEDED]),
        })
        .run();
      if (failedAt === undefined) return;
      db.update(ciRepairs)
        .set({ ...UNDIVIDED, state: DETECTED })
        .where(
          and(
            eq(ciRepairs.originRunId, originRunId),
            eq(ciRepairs.headSha, headSha),
            eq(ciRepairs.state, GAVE_UP),
            lt(ciRepairs.finishedAt, failedAt),
          ),
        )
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
    startRerun(id, { cause, jobIds, at }) {
      const changed = db
        .update(ciRepairs)
        .set({
          state: RERUN,
          cause,
          reason: null,
          rerunJobIds: JSON.stringify(jobIds),
          rerunAt: at,
          diagnosedAt: at,
        })
        .where(
          and(
            eq(ciRepairs.id, id),
            eq(ciRepairs.state, DETECTED),
            isNull(ciRepairs.rerunAt),
          ),
        )
        .returning({ id: ciRepairs.id })
        .all();
      return changed.length > 0;
    },
    giveUpRerun(id, { reason, at }) {
      db.update(ciRepairs)
        .set({ state: GAVE_UP, reason, finishedAt: at })
        .where(and(eq(ciRepairs.id, id), eq(ciRepairs.state, RERUN)))
        .run();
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
