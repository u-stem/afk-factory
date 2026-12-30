import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  ne,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";

import type {
  CiFix,
  CiRepair,
  CiRepairRead,
  CiRepairStore,
} from "@/server/application/ports/ci-repair-store";
import type {
  ChangeRequestEntryKind,
  ChangeRequestReplyKind,
} from "@/server/domain/change-request";
import {
  type CiRepairState,
  type CiRerun,
  isCiFailureCause,
  isCiRepairReason,
  isCiRepairState,
  isCiRerunProblem,
} from "@/server/domain/ci-repair";
import type { RunResult } from "@/server/domain/run";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  ciRepairs,
  runs,
} from "@/server/infrastructure/db/schema";
import { insertRequest } from "@/server/infrastructure/db/sqlite-change-request-repository";

const DETECTED: CiRepairState = "detected";
const RECOVERED: CiRepairState = "recovered";
const SUPERSEDED: CiRepairState = "superseded";
const GAVE_UP: CiRepairState = "gave_up";
const RERUN: CiRepairState = "rerun";
const FIXING: CiRepairState = "fixing";
const AUTO_CI: ChangeRequestEntryKind = "auto_ci";
const DECLINE: ChangeRequestReplyKind = "decline";
// 修正の実行が、まだ終わっていない結果。
const LIVE_RESULTS: readonly string[] = [
  "running",
  "paused",
] satisfies readonly RunResult[];
// 同じ先頭の CI が通るか、先頭が替われば、終わる状態。`fixing` は、修正の実行の結果から決めるので、入れない。
const ENDED_BY_HEAD: readonly CiRepairState[] = [DETECTED, RERUN, GAVE_UP];
// 原因を分ける前の値。流し直した記録は、含めない。
const UNDIVIDED = {
  cause: null,
  reason: null,
  diagnosedAt: null,
  finishedAt: null,
  changeRequestId: null,
} as const;

type Transaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

/**
 * 修正の依頼を並べた失敗を、見つけた所(`detected`)に戻す。依頼は変えない。
 *
 * 並んでいる依頼の中身を、レビューの指摘に差し替えるときに、同じトランザクションで呼ぶ。
 * その依頼を指す失敗がなければ、何もしない。
 *
 * @param tx 呼ぶ側のトランザクション。
 * @param changeRequestId 並んでいる依頼の ID。
 */
export function detachCiFix(tx: Transaction, changeRequestId: string): void {
  tx.update(ciRepairs)
    .set({ ...UNDIVIDED, state: DETECTED })
    .where(
      and(
        eq(ciRepairs.changeRequestId, changeRequestId),
        eq(ciRepairs.state, FIXING),
      ),
    )
    .run();
}

function invalidRow(id: string, field: string): CiRepairRead {
  return {
    kind: "invalid",
    error: new Error(`Invalid CI repair row ${id}: ${field} invalid_value`),
  };
}

const jobIdsSchema = z.array(z.number().int().positive()).min(1);

// 流し直した記録。流し直していなければ null。一部の列だけがあるか、形が正しくなければ undefined。
function rerunOf({
  rerunJobIds,
  rerunAt,
  rerunProblem: problem,
}: typeof ciRepairs.$inferSelect): CiRerun | null | undefined {
  if (problem !== null && !isCiRerunProblem(problem)) return undefined;
  if (rerunJobIds === null && rerunAt === null) {
    return problem === null ? null : undefined;
  }
  if (rerunJobIds === null || rerunAt === null) return undefined;
  try {
    const jobIds = jobIdsSchema.safeParse(JSON.parse(rerunJobIds));
    return jobIds.success
      ? { jobIds: jobIds.data, at: rerunAt, problem }
      : undefined;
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
        .set({
          state: GAVE_UP,
          reason,
          rerunProblem: isCiRerunProblem(reason) ? reason : null,
          finishedAt: at,
        })
        .where(and(eq(ciRepairs.id, id), eq(ciRepairs.state, RERUN)))
        .run();
    },
    reopenRerun(id) {
      db.update(ciRepairs)
        .set({ ...UNDIVIDED, state: DETECTED })
        .where(and(eq(ciRepairs.id, id), eq(ciRepairs.state, RERUN)))
        .run();
    },
    startFix(id, { cause, at, request }) {
      return db.transaction(
        (tx) => {
          const queued = tx
            .select({ id: changeRequests.id })
            .from(changeRequests)
            .where(
              and(
                eq(changeRequests.workItemId, request.workItemId),
                isNull(changeRequests.runId),
                isNull(changeRequests.withdrawnAt),
              ),
            )
            .get();
          const open = tx
            .select({ id: ciRepairs.id })
            .from(ciRepairs)
            .where(and(eq(ciRepairs.id, id), eq(ciRepairs.state, DETECTED)))
            .get();
          if (queued !== undefined || open === undefined) return false;
          insertRequest(tx, request);
          tx.update(ciRepairs)
            .set({
              state: FIXING,
              cause,
              reason: null,
              diagnosedAt: at,
              changeRequestId: request.id,
            })
            .where(eq(ciRepairs.id, id))
            .run();
          return true;
        },
        { behavior: "immediate" },
      );
    },
    listFixes() {
      const fixes = new Map<string, CiFix>();
      const rows = db
        .select({
          id: ciRepairs.id,
          originRunId: ciRepairs.originRunId,
          headSha: ciRepairs.headSha,
          withdrawnAt: changeRequests.withdrawnAt,
          result: runs.result,
          pushedSha: runs.pushedSha,
          kind: changeRequestEntries.kind,
          replyKind: changeRequestEntries.replyKind,
        })
        .from(ciRepairs)
        .innerJoin(
          changeRequests,
          eq(changeRequests.id, ciRepairs.changeRequestId),
        )
        .innerJoin(
          changeRequestEntries,
          eq(changeRequestEntries.changeRequestId, changeRequests.id),
        )
        .leftJoin(runs, eq(runs.id, changeRequests.runId))
        .where(eq(ciRepairs.state, FIXING))
        .orderBy(asc(ciRepairs.detectedAt), asc(ciRepairs.id))
        .all();
      for (const row of rows) {
        const isCi = row.kind === AUTO_CI;
        const known = fixes.get(row.id);
        fixes.set(row.id, {
          id: row.id,
          originRunId: row.originRunId,
          headSha: row.headSha,
          alone: isCi && known?.alone !== false,
          progress: {
            withdrawn: row.withdrawnAt !== null,
            run:
              row.result === null
                ? null
                : {
                    ended: !LIVE_RESULTS.includes(row.result),
                    pushed: row.pushedSha !== null,
                  },
            declined:
              (isCi && row.replyKind === DECLINE) ||
              known?.progress.declined === true,
          },
        });
      }
      return [...fixes.values()];
    },
    finishFix(id, outcome, at) {
      db.update(ciRepairs)
        .set({
          state: outcome.state,
          reason: "reason" in outcome ? outcome.reason : null,
          finishedAt: at,
        })
        .where(and(eq(ciRepairs.id, id), eq(ciRepairs.state, FIXING)))
        .run();
    },
    releaseFix(id, at) {
      return db.transaction(
        (tx) => {
          const requestId = tx
            .select({ requestId: ciRepairs.changeRequestId })
            .from(ciRepairs)
            .where(and(eq(ciRepairs.id, id), eq(ciRepairs.state, FIXING)))
            .get()?.requestId;
          if (requestId == null) return false;
          // 確かめた後に、人の依頼かコメントが足されていれば、取り下げない。
          const mixed = tx
            .select({ id: changeRequestEntries.id })
            .from(changeRequestEntries)
            .where(
              and(
                eq(changeRequestEntries.changeRequestId, requestId),
                ne(changeRequestEntries.kind, AUTO_CI),
              ),
            )
            .get();
          if (mixed !== undefined) return false;
          const withdrawn = tx
            .update(changeRequests)
            .set({ withdrawnAt: at })
            .where(
              and(
                eq(changeRequests.id, requestId),
                isNull(changeRequests.runId),
                isNull(changeRequests.withdrawnAt),
              ),
            )
            .returning({ id: changeRequests.id })
            .all();
          if (withdrawn.length === 0) return false;
          detachCiFix(tx, requestId);
          return true;
        },
        { behavior: "immediate" },
      );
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
