import { eq, sql } from "drizzle-orm";

import type { PullRequestReviewStore } from "@/server/application/ports/pull-request-review-store";
import { isReviewDraft } from "@/server/domain/factory-settings";
import type {
  ReviewMode,
  ReviewTrigger,
} from "@/server/domain/pull-request-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { pullRequestReviews } from "@/server/infrastructure/db/schema";

// 読み戻す値の確かめ。値は domain が決める(`ReviewMode`、`ReviewTrigger`)。
const MODES: readonly ReviewMode[] = ["executing", "read_only"];
const LABEL_TRIGGER: ReviewTrigger = "label";

function isReviewMode(value: string): value is ReviewMode {
  return MODES.some((mode) => mode === value);
}

function invalid(id: string, field: string): never {
  throw new Error(
    `Invalid pull request review row ${id}: ${field} invalid_value`,
  );
}

/**
 * SQLite に保存する `PullRequestReviewStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns レビューの実行ごとの記録の保存先。
 */
export function createSqlitePullRequestReviewStore(
  db: AppDatabase,
): PullRequestReviewStore {
  return {
    record(review) {
      const values = {
        githubNodeId: review.pullRequestId,
        headSha: review.headSha,
        viewerLogin: review.viewerLogin,
        configSha: review.configSha,
        mode: review.mode,
        trigger: review.trigger,
        draftPolicy: review.draftPolicy,
        executed: false,
        stopReason: null,
        createdAt: review.createdAt,
      };
      // 実行ごとに1行まで。準備からやり直した実行は、同じ行を新しい値に書き換える。
      db.insert(pullRequestReviews)
        .values({ id: review.id, runId: review.runId, ...values })
        .onConflictDoUpdate({
          target: pullRequestReviews.runId,
          set: values,
        })
        .run();
    },

    findByRunId(runId) {
      const row = db
        .select()
        .from(pullRequestReviews)
        .where(eq(pullRequestReviews.runId, runId))
        .get();
      if (row === undefined) return undefined;
      // 方式ときっかけは DB では検査しない文字列なので、読み戻すときに確かめる。
      if (!isReviewMode(row.mode)) return invalid(row.id, "mode");
      if (row.trigger !== LABEL_TRIGGER) return invalid(row.id, "trigger");
      if (!isReviewDraft(row.draftPolicy)) {
        return invalid(row.id, "draft_policy");
      }
      return {
        id: row.id,
        pullRequestId: row.githubNodeId,
        runId: row.runId,
        headSha: row.headSha,
        viewerLogin: row.viewerLogin,
        configSha: row.configSha,
        mode: row.mode,
        trigger: row.trigger,
        draftPolicy: row.draftPolicy,
        createdAt: row.createdAt,
        reads: {
          started: row.readsStarted,
          audited: row.readsAudited,
          reads: row.readsTotal,
          matched: row.readsMatched,
          outside: row.readsOutside,
          unconfirmed: row.readsUnconfirmed,
          unknown: row.readsUnknown,
        },
        executed: row.executed,
        stopReason: row.stopReason,
      };
    },

    settle(runId, execution) {
      db.update(pullRequestReviews)
        .set({
          executed: execution.executed,
          stopReason: execution.stopReason,
        })
        .where(eq(pullRequestReviews.runId, runId))
        .run();
    },

    beginReads(runId) {
      db.update(pullRequestReviews)
        .set({ readsStarted: sql`${pullRequestReviews.readsStarted} + 1` })
        .where(eq(pullRequestReviews.runId, runId))
        .run();
    },

    endReads(runId, audit) {
      if (audit === undefined) return;
      db.update(pullRequestReviews)
        .set({
          readsAudited: sql`${pullRequestReviews.readsAudited} + 1`,
          readsTotal: sql`${pullRequestReviews.readsTotal} + ${audit.reads}`,
          readsMatched: sql`${pullRequestReviews.readsMatched} + ${audit.matched}`,
          readsOutside: sql`${pullRequestReviews.readsOutside} + ${audit.outside}`,
          readsUnconfirmed: sql`${pullRequestReviews.readsUnconfirmed} + ${audit.unconfirmed}`,
          readsUnknown: sql`${pullRequestReviews.readsUnknown} + ${audit.unknown}`,
        })
        .where(eq(pullRequestReviews.runId, runId))
        .run();
    },
  };
}
