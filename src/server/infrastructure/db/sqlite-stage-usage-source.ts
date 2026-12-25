import {
  and,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  or,
  type SQL,
  sql,
  type SQLWrapper,
} from "drizzle-orm";

import type {
  StageUsageRecord,
  StageUsageSource,
} from "@/server/application/ports/stage-usage-source";
import type { GateDocument } from "@/server/domain/gate-document";
import type { SecondarySessionRole } from "@/server/domain/run-session";
import { LIMIT_KINDS, limitStopReason } from "@/server/domain/stage-cap";
import { type LimitedStage, readLimitStop } from "@/server/domain/stage-limits";
import { parseJsonColumn } from "@/server/infrastructure/db/json-column";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  prClaimChecks,
  prePrReviewCoordinations,
  prePrReviewFixes,
  prePrReviewReaders,
  prePrReviews,
  runDesignMockups,
  runDesignRefutations,
  runDesigns,
  runRequirements,
  runs,
  runSessions,
} from "@/server/infrastructure/db/schema";

// 工程の上限で止まった理由の値。1回の実行の上限で止まった値(`run_budget` など)は、工程の上限を決める材料にならないので、含めない。
const STAGE_CAP_REASONS = LIMIT_KINDS.map((kind) =>
  limitStopReason(kind, "stage"),
);

// 金額か時間を使った記録か。時間の上限で止めた起動は、金額を知らせずに終わることがあるので、片方だけの記録も残す。
const spent = (costUsd: SQLWrapper, activeMs: SQLWrapper) =>
  or(gt(costUsd, 0), gt(activeMs, 0));

// 条件を、真偽の列にする。条件が NULL(理由がない)なら、偽にする。
const flag = (condition: SQL | undefined) =>
  sql<boolean>`coalesce(${condition}, 0)`.mapWith(Boolean);

const cappedReason = (reason: SQLWrapper) => inArray(reason, STAGE_CAP_REASONS);

/**
 * SQLite から、工程ごとの実績を読む `StageUsageSource` を作る。
 *
 * 数え方の SSOT は docs/factory/limits.md の「工程ごとの実績」にある。
 * 並びは、実行の ID の新しい順である。ID は時刻の順に並び(UUID v7)、どの表も ID が主キーの先頭なので、件数が揃ったところで読み終える。
 * 上限で失敗した実行は少ないので、`runs` の部分索引で探す。分けて読んだ回は、件数に満たない間、`pre_pr_reviews` を最後までたどる。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 工程ごとの実績の読み出し。
 */
export function createSqliteStageUsageSource(
  db: AppDatabase,
): StageUsageSource {
  // 書けた文書の記録に、工程の上限か1回の実行の上限で失敗した実行を足す。失敗した実行は、文書を持たないので、2つは重ならない。
  function withLimitFailures(
    stage: GateDocument,
    written: readonly {
      readonly runId: string;
      readonly costUsd: number;
      readonly activeMs: number;
    }[],
    limit: number,
  ): readonly StageUsageRecord[] {
    const failed = db
      .select({
        runId: runs.id,
        costUsd: runSessions.costUsd,
        activeMs: runSessions.activeMs,
        limitStop: runs.limitStop,
      })
      .from(runs)
      .innerJoin(
        runSessions,
        and(
          eq(runSessions.runId, runs.id),
          eq(runSessions.role, stage satisfies SecondarySessionRole),
        ),
      )
      .where(
        and(
          // 部分索引(`runs_limit_stop_idx`)を使わせる条件。
          isNotNull(runs.limitStop),
          // 壊れた JSON を `json_extract` に渡すと、読み出しの全部が失敗する。
          sql`case when json_valid(${runs.limitStop}) then json_extract(${runs.limitStop}, '$.stage') end = ${stage}`,
          spent(runSessions.costUsd, runSessions.activeMs),
        ),
      )
      .orderBy(desc(runs.id))
      .limit(limit)
      .all();
    return [
      ...written.map((row) => ({ ...row, stoppedAtLimit: false })),
      ...failed.map(({ limitStop, ...row }) => ({
        ...row,
        stoppedAtLimit:
          readLimitStop(parseJsonColumn(limitStop))?.owner === "stage",
      })),
    ]
      .toSorted((a, b) => (a.runId < b.runId ? 1 : -1))
      .slice(0, limit)
      .map(({ costUsd, activeMs, stoppedAtLimit }) => ({
        costUsd,
        activeMs,
        stoppedAtLimit,
      }));
  }

  const requirements = (limit: number) =>
    withLimitFailures(
      "requirements",
      db
        .select({
          runId: runRequirements.runId,
          costUsd: runRequirements.costUsd,
          activeMs: runRequirements.activeMs,
        })
        .from(runRequirements)
        .where(spent(runRequirements.costUsd, runRequirements.activeMs))
        .orderBy(desc(runRequirements.runId))
        .limit(limit)
        .all(),
      limit,
    );

  // 設計の記録の費用は、反論への答えの分を含む。設計の上限は、反証の前の設計にだけ掛かるので、反証があれば、その前までの分を使う。
  function design(limit: number) {
    const costUsd = sql<number>`coalesce(${runDesignRefutations.draftCostUsd}, ${runDesigns.costUsd})`;
    const activeMs = sql<number>`coalesce(${runDesignRefutations.draftActiveMs}, ${runDesigns.activeMs})`;
    return withLimitFailures(
      "design",
      db
        .select({ runId: runDesigns.runId, costUsd, activeMs })
        .from(runDesigns)
        .leftJoin(
          runDesignRefutations,
          eq(runDesignRefutations.runId, runDesigns.runId),
        )
        .where(spent(costUsd, activeMs))
        .orderBy(desc(runDesigns.runId))
        .limit(limit)
        .all(),
      limit,
    );
  }

  const refutation = (limit: number) =>
    db
      .select({
        costUsd: runDesignRefutations.costUsd,
        activeMs: runDesignRefutations.activeMs,
        stoppedAtLimit: flag(
          and(
            eq(runDesignRefutations.outcome, "failed"),
            cappedReason(runDesignRefutations.reason),
          ),
        ),
      })
      .from(runDesignRefutations)
      .where(spent(runDesignRefutations.costUsd, runDesignRefutations.activeMs))
      .orderBy(desc(runDesignRefutations.runId))
      .limit(limit)
      .all();

  function refutationAnswer(limit: number) {
    const costUsd = sql<number>`${runDesigns.costUsd} - ${runDesignRefutations.draftCostUsd}`;
    const activeMs = sql<number>`${runDesigns.activeMs} - ${runDesignRefutations.draftActiveMs}`;
    return db
      .select({
        costUsd,
        activeMs,
        stoppedAtLimit: flag(cappedReason(runDesignRefutations.answerStop)),
      })
      .from(runDesigns)
      .innerJoin(
        runDesignRefutations,
        eq(runDesignRefutations.runId, runDesigns.runId),
      )
      .where(spent(costUsd, activeMs))
      .orderBy(desc(runDesigns.runId))
      .limit(limit)
      .all();
  }

  // 作らなかった行(`not_needed`)の理由は、エージェントの文である。上限の値と同じ文でも数えないよう、結果も見る。
  const mockup = (limit: number) =>
    db
      .select({
        costUsd: runDesignMockups.costUsd,
        activeMs: runDesignMockups.activeMs,
        stoppedAtLimit: flag(
          and(
            eq(runDesignMockups.outcome, "failed"),
            cappedReason(runDesignMockups.reason),
          ),
        ),
      })
      .from(runDesignMockups)
      .where(spent(runDesignMockups.costUsd, runDesignMockups.activeMs))
      .orderBy(desc(runDesignMockups.runId))
      .limit(limit)
      .all();

  // 1人の上限は、いつもの観点を見る読み手(0番)に掛かる。分けて読んだ回も、その読み手の分だけを数える。
  // レビューが失敗になるのは、その読み手が終えられなかったときだけなので、理由はレビューの行から読む。
  function prePrReview(limit: number) {
    const costUsd = sql<number>`coalesce(${prePrReviewReaders.costUsd}, ${prePrReviews.costUsd})`;
    const activeMs = sql<number>`coalesce(${prePrReviewReaders.activeMs}, ${prePrReviews.activeMs})`;
    return db
      .select({
        costUsd,
        activeMs,
        stoppedAtLimit: flag(
          and(
            eq(prePrReviews.outcome, "failed"),
            cappedReason(prePrReviews.reason),
          ),
        ),
      })
      .from(prePrReviews)
      .leftJoin(
        prePrReviewReaders,
        and(
          eq(prePrReviewReaders.runId, prePrReviews.runId),
          eq(prePrReviewReaders.headSha, prePrReviews.headSha),
          eq(prePrReviewReaders.index, 0),
        ),
      )
      .where(spent(costUsd, activeMs))
      .orderBy(desc(prePrReviews.runId), desc(prePrReviews.createdAt))
      .limit(limit)
      .all();
  }

  // 足した読み手が動いた回だけを、分けて読んだ回とする。全体の上限で止まるのは、足した読み手か、まとめ役である。
  function prePrReviewTotal(limit: number) {
    const extraReader = (condition: SQL | undefined) =>
      exists(
        db
          .select({ found: sql`1` })
          .from(prePrReviewReaders)
          .where(
            and(
              eq(prePrReviewReaders.runId, prePrReviews.runId),
              eq(prePrReviewReaders.headSha, prePrReviews.headSha),
              gt(prePrReviewReaders.index, 0),
              condition,
            ),
          ),
      );
    return db
      .select({
        costUsd: prePrReviews.costUsd,
        activeMs: prePrReviews.activeMs,
        stoppedAtLimit: flag(
          or(
            extraReader(cappedReason(prePrReviewReaders.reason)),
            cappedReason(prePrReviewCoordinations.reason),
          ),
        ),
      })
      .from(prePrReviews)
      .leftJoin(
        prePrReviewCoordinations,
        and(
          eq(prePrReviewCoordinations.runId, prePrReviews.runId),
          eq(prePrReviewCoordinations.headSha, prePrReviews.headSha),
        ),
      )
      .where(
        extraReader(
          spent(prePrReviewReaders.costUsd, prePrReviewReaders.activeMs),
        ),
      )
      .orderBy(desc(prePrReviews.runId), desc(prePrReviews.createdAt))
      .limit(limit)
      .all();
  }

  // 直しの上限は、同じ実行の直しの合計に掛かるので、実行ごとに足して1件にする。
  function prePrFix(limit: number) {
    const costUsd = sql<number>`sum(${prePrReviewFixes.costUsd})`;
    const activeMs = sql<number>`sum(${prePrReviewFixes.activeMs})`;
    return db
      .select({
        costUsd,
        activeMs,
        stoppedAtLimit: flag(
          sql`max(${cappedReason(prePrReviewFixes.reason)})`,
        ),
      })
      .from(prePrReviewFixes)
      .groupBy(prePrReviewFixes.runId)
      .having(spent(costUsd, activeMs))
      .orderBy(desc(prePrReviewFixes.runId))
      .limit(limit)
      .all();
  }

  // 結合の順を固定する。任せると、起動の表の全部を先に読む。
  const claimCheck = (limit: number) =>
    db
      .select({
        costUsd: runSessions.costUsd,
        activeMs: runSessions.activeMs,
        stoppedAtLimit: flag(cappedReason(prClaimChecks.reason)),
      })
      .from(prClaimChecks)
      .crossJoin(runSessions)
      .where(
        and(
          eq(runSessions.runId, prClaimChecks.runId),
          eq(runSessions.role, "claim_check" satisfies SecondarySessionRole),
          spent(runSessions.costUsd, runSessions.activeMs),
        ),
      )
      .orderBy(desc(prClaimChecks.runId))
      .limit(limit)
      .all();

  const readers: Readonly<
    Record<LimitedStage, (limit: number) => readonly StageUsageRecord[]>
  > = {
    requirements,
    design,
    refutation,
    refutationAnswer,
    mockup,
    prePrReview,
    prePrReviewTotal,
    prePrFix,
    claimCheck,
  };

  return { listRecent: (stage, limit) => readers[stage](limit) };
}
