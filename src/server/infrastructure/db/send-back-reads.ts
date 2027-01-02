import { and, asc, count, eq, isNotNull, lt, max, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import {
  type ChangeRequestEntryKind,
  isChangeRequestEntryKind,
} from "@/server/domain/change-request";
import { GATE_DOCUMENTS } from "@/server/domain/gate-document";
import type { MetricsPeriod } from "@/server/domain/metrics";
import type { MetricsScope } from "@/server/domain/metrics-scope";
import {
  type GateRedoRoute,
  gateRedoRouteOf,
  type SendBackInput,
} from "@/server/domain/metrics-send-backs";
import { type CloseReason, isCloseReason } from "@/server/domain/run";
import { runInScope } from "@/server/infrastructure/db/metrics-scope";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  IMPLEMENTATION_ONLY,
  within,
} from "@/server/infrastructure/db/run-filters";
import {
  changeRequestEntries,
  changeRequests,
  designRedos,
  requirementsRedos,
  runDesigns,
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";

// 文書のやり直しの、戻り方。頼んだ時刻で期間に入れる。
// 要件のやり直しは、前の実行が設計を書いていれば、設計の門で頼んだものである(`gateRedoRouteOf`)。
// 注文の文(`note`)は読まない。
function readGateRedos(
  db: AppDatabase,
  period: MetricsPeriod,
  scope: MetricsScope,
): GateRedoRoute[] {
  const requirements = db
    .select({ designRunId: runDesigns.runId })
    .from(requirementsRedos)
    .innerJoin(runs, eq(runs.id, requirementsRedos.runId))
    .innerJoin(workItems, eq(workItems.id, runs.workItemId))
    .leftJoin(runDesigns, eq(runDesigns.runId, requirementsRedos.previousRunId))
    .where(
      and(
        within(requirementsRedos.createdAt, period),
        IMPLEMENTATION_ONLY,
        runInScope(runs.id, scope),
      ),
    )
    .orderBy(asc(requirementsRedos.createdAt), asc(requirementsRedos.runId))
    .all()
    .map((row) => gateRedoRouteOf("requirements", row.designRunId !== null));
  // 集計は常に1行を返す。型の上で行がないことを考えずに済むよう、合計する。
  const designs = db
    .select({ total: count() })
    .from(designRedos)
    .innerJoin(runs, eq(runs.id, designRedos.runId))
    .innerJoin(workItems, eq(workItems.id, runs.workItemId))
    .where(
      and(
        within(designRedos.createdAt, period),
        IMPLEMENTATION_ONLY,
        runInScope(runs.id, scope),
      ),
    )
    .all()
    .reduce((sum, row) => sum + row.total, 0);
  return [
    ...requirements,
    ...Array.from(
      { length: designs },
      (): GateRedoRoute => "design_gate_to_design",
    ),
  ];
}

// 状態の履歴のうち、理由が `reason` で、期間の中にある行の数。
function countStatusChanges(
  db: AppDatabase,
  period: MetricsPeriod,
  scope: MetricsScope,
  reason: string,
): number {
  return db
    .select({ total: count() })
    .from(workItemStatusChanges)
    .innerJoin(workItems, eq(workItems.id, workItemStatusChanges.workItemId))
    .where(
      and(
        eq(workItemStatusChanges.reason, reason),
        within(workItemStatusChanges.changedAt, period),
        IMPLEMENTATION_ONLY,
        runInScope(workItemStatusChanges.runId, scope),
      ),
    )
    .all()
    .reduce((sum, row) => sum + row.total, 0);
}

// 期間の中に始めた修正の実行の、依頼ごとの中身の種別。依頼で始めた実行の開始時刻で期間に入れる。
// 実行を始めていない依頼(並んでいるものと、始める前に取り下げたもの)は、実行を持たないので入らない。
// 中身の文(`body`)と答えの文(`reply_body`)は読まない。
function readChangeRequestKinds(
  db: AppDatabase,
  period: MetricsPeriod,
  scope: MetricsScope,
): ChangeRequestEntryKind[][] {
  const rows = db
    .select({
      requestId: changeRequests.id,
      entryId: changeRequestEntries.id,
      kind: changeRequestEntries.kind,
    })
    .from(changeRequests)
    .innerJoin(runs, eq(runs.id, changeRequests.runId))
    .innerJoin(workItems, eq(workItems.id, changeRequests.workItemId))
    .leftJoin(
      changeRequestEntries,
      eq(changeRequestEntries.changeRequestId, changeRequests.id),
    )
    .where(
      and(
        within(runs.startedAt, period),
        IMPLEMENTATION_ONLY,
        runInScope(runs.id, scope),
      ),
    )
    .orderBy(asc(changeRequests.id), asc(changeRequestEntries.position))
    .all();
  const kinds = new Map<string, ChangeRequestEntryKind[]>();
  for (const row of rows) {
    const list = kinds.get(row.requestId) ?? [];
    kinds.set(row.requestId, list);
    if (row.entryId === null || row.kind === null) continue;
    // 種別は DB では検査しない文字列なので、読み戻すときに確かめる。
    if (!isChangeRequestEntryKind(row.kind)) {
      throw new Error(
        `Invalid change request entry row ${row.entryId}: kind invalid_value`,
      );
    }
    list.push(row.kind);
  }
  return [...kinds.values()];
}

// 確認待ちの PR を閉じてやり直した回の、閉じた理由。やり直した時刻で期間に入れる。
// やり直し(`retry`)の直前の状態の履歴が、PR を閉じて中止にした行(`pr_closed`)であるものを数える。
// 元の状態は問わない。修正の実行が動いている間に GitHub で PR が閉じられると、元の状態が進行中か一時停止になるが、
// PR の確認待ちの間に閉じられたことに変わりはないため。
// 閉じた理由は、その行の実行(PR を作った実行)が持つ。
function readPullRequestRedos(
  db: AppDatabase,
  period: MetricsPeriod,
  scope: MetricsScope,
): (CloseReason | null)[] {
  const retry = alias(workItemStatusChanges, "retry");
  const earlier = alias(workItemStatusChanges, "earlier");
  const previous = alias(workItemStatusChanges, "previous");
  // 通し番号は、足した順に増える。同じタスクの、やり直しの直前の行である。
  const previousId = db
    .select({ id: max(earlier.id) })
    .from(earlier)
    .where(
      and(eq(earlier.workItemId, retry.workItemId), lt(earlier.id, retry.id)),
    );
  const rows = db
    .select({
      retryId: retry.id,
      runId: runs.id,
      closeReason: runs.closeReason,
    })
    .from(retry)
    .innerJoin(workItems, eq(workItems.id, retry.workItemId))
    .innerJoin(previous, eq(previous.id, sql`(${previousId})`))
    .innerJoin(runs, eq(runs.id, previous.runId))
    .where(
      and(
        eq(retry.reason, "retry"),
        within(retry.changedAt, period),
        IMPLEMENTATION_ONLY,
        runInScope(previous.runId, scope),
        eq(previous.toStatus, "canceled"),
        eq(previous.reason, "pr_closed"),
        isNotNull(previous.runId),
      ),
    )
    .orderBy(asc(retry.changedAt), asc(retry.id))
    .all();
  return rows.map((row) => {
    const { closeReason } = row;
    // 閉じた理由は DB では検査しない文字列なので、読み戻すときに確かめる(保存先の `toRun` と同じ)。
    if (closeReason !== null && !isCloseReason(closeReason)) {
      throw new Error(
        `Invalid run row ${row.runId}: closeReason invalid_value`,
      );
    }
    return closeReason;
  });
}

/**
 * 期間の、差し戻しと修正依頼の数字の計算に使うものを読む。
 *
 * 実装の流れのタスクだけを数える(初期設定、調査、レビューのタスクは入れない)。削除の印を付けたタスクの分は、完全に消すまで入れる。
 * 人が書いた注文と依頼の文と、修正の実行の答えの文は読まない。
 * 読み戻した値が正しくなければ、行の ID を付けた例外を投げる。
 *
 * @param db `openDatabase` で開いた接続。
 * @param period 期間。
 * @param scope 絞り込み。修正か書き直しの実行か、履歴の行の実行で決める。
 * @returns 計算に使うもの。
 */
export function readSendBacks(
  db: AppDatabase,
  period: MetricsPeriod,
  scope: MetricsScope,
): SendBackInput {
  return {
    gateRedos: readGateRedos(db, period, scope),
    gateArrivals: {
      requirements: countStatusChanges(
        db,
        period,
        scope,
        GATE_DOCUMENTS.requirements.written,
      ),
      design: countStatusChanges(
        db,
        period,
        scope,
        GATE_DOCUMENTS.design.written,
      ),
    },
    changeRequestKinds: readChangeRequestKinds(db, period, scope),
    pullRequestRedos: readPullRequestRedos(db, period, scope),
    pullRequestsInReview: countStatusChanges(db, period, scope, "pr_created"),
  };
}
