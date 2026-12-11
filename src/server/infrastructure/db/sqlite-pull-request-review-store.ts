import {
  and,
  asc,
  desc,
  eq,
  isNotNull,
  isNull,
  lt,
  ne,
  sql,
} from "drizzle-orm";

import type {
  PreviousReview,
  PullRequestReviewStore,
  ReviewReply,
} from "@/server/application/ports/pull-request-review-store";
import { isReviewDraft } from "@/server/domain/factory-settings";
import {
  isReviewTrigger,
  type ReviewMode,
  type ReviewTrigger,
} from "@/server/domain/pull-request-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  githubPullRequests,
  pullRequestReviewReplies,
  pullRequestReviews,
  runs,
} from "@/server/infrastructure/db/schema";
import { parseStoredReviewReport } from "@/server/infrastructure/review-report";

// 読み戻す値の確かめ。値は domain が決める(`ReviewMode`、`ReviewTrigger`)。
const MODES: readonly ReviewMode[] = ["executing", "read_only"];
const LABEL_TRIGGER: ReviewTrigger = "label";
const REPLY_TRIGGER: ReviewTrigger = "reply";

// 返信の記録の扱い。値は domain が決める。
const COUNTED = "counted";

// 前のレビューを探すときに、報告が読み戻せないレビューを飛ばして、さかのぼる数の上限。
const PREVIOUS_LOOKBACK = 10;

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
      // 受け取り待ちの再レビューを消し、返信を結ぶのは、記録を書くのと同じトランザクションにする。
      // 記録だけが残ると、同じ返信が、次の実行にも結ばれるため。
      db.transaction(
        (tx) => {
          const written = tx
            .insert(pullRequestReviews)
            .values({ id: review.id, runId: review.runId, ...values })
            .onConflictDoUpdate({
              target: pullRequestReviews.runId,
              set: values,
            })
            .returning({ id: pullRequestReviews.id })
            .get();
          tx.update(githubPullRequests)
            .set({ rereviewTrigger: null })
            .where(eq(githubPullRequests.githubNodeId, review.pullRequestId))
            .run();
          if (review.trigger === REPLY_TRIGGER) {
            tx.update(pullRequestReviewReplies)
              .set({ reviewId: written.id })
              .where(
                and(
                  eq(
                    pullRequestReviewReplies.pullRequestId,
                    review.pullRequestId,
                  ),
                  eq(pullRequestReviewReplies.disposition, COUNTED),
                  isNull(pullRequestReviewReplies.reviewId),
                ),
              )
              .run();
          }
        },
        { behavior: "immediate" },
      );
    },

    findRereview(runId, pullRequestId) {
      const own = db
        .select({
          id: pullRequestReviews.id,
          trigger: pullRequestReviews.trigger,
          createdAt: pullRequestReviews.createdAt,
        })
        .from(pullRequestReviews)
        .where(eq(pullRequestReviews.runId, runId))
        .get();
      const waiting = db
        .select({ trigger: githubPullRequests.rereviewTrigger })
        .from(githubPullRequests)
        .where(eq(githubPullRequests.githubNodeId, pullRequestId))
        .get()?.trigger;
      const trigger = (() => {
        const value =
          own === undefined ? (waiting ?? LABEL_TRIGGER) : own.trigger;
        if (!isReviewTrigger(value)) return invalid(runId, "trigger");
        return value;
      })();
      // 返信は、実行の記録に結んだものか、まだ結んでいない(記録がない実行が受け取る)ものである。
      const replyRows = db
        .select()
        .from(pullRequestReviewReplies)
        .where(
          and(
            eq(pullRequestReviewReplies.disposition, COUNTED),
            own === undefined
              ? and(
                  eq(pullRequestReviewReplies.pullRequestId, pullRequestId),
                  isNull(pullRequestReviewReplies.reviewId),
                )
              : eq(pullRequestReviewReplies.reviewId, own.id),
          ),
        )
        .orderBy(
          asc(pullRequestReviewReplies.createdAt),
          asc(pullRequestReviewReplies.githubNodeId),
        )
        .all();
      // 数えた返信は、本文を持つ。持たない行は、書いた側の誤りなので、黙って飛ばさず、例外にする。
      const replies: ReviewReply[] =
        trigger === REPLY_TRIGGER
          ? replyRows.map((row) => {
              if (row.body === null) {
                throw new Error(
                  `Invalid pull request review reply row ${row.githubNodeId}: body invalid_value`,
                );
              }
              return {
                id: row.githubNodeId,
                reviewCommentId: row.reviewCommentId,
                authorLogin: row.authorLogin,
                authorIsViewer: row.authorIsViewer,
                body: row.body,
                path: row.path,
                line: row.line,
                createdAt: row.createdAt,
              };
            })
          : [];
      const candidates = db
        .select({
          headSha: pullRequestReviews.headSha,
          reviewReport: runs.reviewReport,
        })
        .from(pullRequestReviews)
        .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
        .where(
          and(
            eq(pullRequestReviews.githubNodeId, pullRequestId),
            isNotNull(runs.reviewReport),
            ...(own === undefined
              ? []
              : [
                  ne(pullRequestReviews.id, own.id),
                  lt(pullRequestReviews.createdAt, own.createdAt),
                ]),
          ),
        )
        .orderBy(
          desc(pullRequestReviews.createdAt),
          desc(pullRequestReviews.id),
        )
        .limit(PREVIOUS_LOOKBACK)
        .all();
      let previous: PreviousReview | null = null;
      for (const candidate of candidates) {
        const stored = parseStoredReviewReport(candidate.reviewReport);
        if (stored.kind === "report") {
          previous = { headSha: candidate.headSha, report: stored.report };
          break;
        }
      }
      return { trigger, replies, previous };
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
      if (!isReviewTrigger(row.trigger)) return invalid(row.id, "trigger");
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
