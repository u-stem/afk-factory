import {
  and,
  asc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
} from "drizzle-orm";

import type {
  PostableReview,
  ReviewPostStore,
  ReviewPostView,
} from "@/server/application/ports/review-post-store";
import { storedDecisionEntry } from "@/server/domain/decision-entry";
import { isReviewDraft } from "@/server/domain/factory-settings";
import {
  attemptsAfterBegin,
  attemptsAfterPostFailure,
  attemptsAfterRelease,
} from "@/server/domain/post-attempt";
import {
  canBeginReviewPost,
  canSettleReviewPost,
  REVIEW_POST_TRANSITIONS,
  type ReviewPostTarget,
} from "@/server/domain/post-transition";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import {
  isReviewMode,
  isReviewTrigger,
  replyStreak,
} from "@/server/domain/pull-request-review";
import {
  isRequestableSkip,
  isReviewPostReason,
  isReviewPostState,
  matchInlineComments,
  REVIEW_POST_DUE_STATES,
  type ReviewPost,
  type ReviewStatusState,
} from "@/server/domain/review-post";
import {
  fromInlineFindings,
  toInlineFindings,
} from "@/server/infrastructure/db/inline-findings";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { unreadFilesOfRow } from "@/server/infrastructure/db/review-diff-reads";
import {
  githubPullRequests,
  pullRequestReviewComments,
  pullRequestReviewPosts,
  pullRequestReviews,
  reviewPosting,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";
import { registeredRepository } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { isLatestRunOfItem } from "@/server/infrastructure/db/sqlite-run-repository";
import { parseStoredReviewReport } from "@/server/infrastructure/review-report";

// 設定の行の `id`。1行だけを持つので、常にこの値にする。
const POSTING_ID = 1;

// 投稿の候補にするタスクの状態。結果が出たタスクと、完了にしたタスク。
const POSTABLE_STATUSES = ["reported", "done"] as const;

// 人が頼めるタスクの状態。結果を読んでいる確認待ちだけである。完了にしたタスクは、頼めない。
const REQUESTABLE_STATUSES = ["reported"] as const;

type PostRow = typeof pullRequestReviewPosts.$inferSelect;

// 状態と理由は DB では検査しない文字列なので、読み戻すときに確かめる。
function toPost(row: PostRow): ReviewPost {
  if (!isReviewPostState(row.state)) {
    throw new Error(
      `Invalid pull request review post row ${row.id}: state invalid_value`,
    );
  }
  if (row.reason !== null && !isReviewPostReason(row.reason)) {
    throw new Error(
      `Invalid pull request review post row ${row.id}: reason invalid_value`,
    );
  }
  const status = toStatus(row);
  return {
    state: row.state,
    reason: row.reason,
    attempts: row.attempts,
    url: row.reviewUrl,
    draft: row.draft,
    headMoved: row.headMoved,
    status,
    updatedAt: row.updatedAt,
  };
}

// ステータスの列の値。付ける予定(`due`)は、まだ付いていないので、null として読む。
// 保留に書き換える予定(`pending_due`)は、GitHub には、まだ成功が付いているので、成功として読む。
function toStatus(row: PostRow): ReviewStatusState | null {
  switch (row.statusState) {
    case null:
    case "due":
      return null;
    case "pending_due":
    case "success":
      return "success";
    case "pending":
    case "pending_failed":
    case "failed":
      return row.statusState;
    default:
      throw new Error(
        `Invalid pull request review post row ${row.id}: status_state invalid_value`,
      );
  }
}

type Transaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

function findPost(
  tx: Pick<Transaction, "select">,
  reviewId: string,
): PostRow | undefined {
  return tx
    .select()
    .from(pullRequestReviewPosts)
    .where(eq(pullRequestReviewPosts.reviewId, reviewId))
    .get();
}

/**
 * SQLite に保存する `ReviewPostStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns レビューの GitHub への投稿の記録の保存先。
 */
export function createSqliteReviewPostStore(db: AppDatabase): ReviewPostStore {
  // 結果を書く行を、状態を限って更新する。なければ、結果を書く先がないので、例外を投げる。
  function update(
    postId: string,
    states: readonly string[],
    changes: Partial<typeof pullRequestReviewPosts.$inferInsert>,
  ): void {
    const updated = db
      .update(pullRequestReviewPosts)
      .set(changes)
      .where(
        and(
          eq(pullRequestReviewPosts.id, postId),
          inArray(pullRequestReviewPosts.state, [...states]),
        ),
      )
      .returning({ id: pullRequestReviewPosts.id })
      .all();
    if (updated.length === 0) {
      throw new Error(`No review post to write the result of: ${postId}`);
    }
  }

  // 結果をエージェントに渡した前のレビューの、指摘の数を読む。レビューがないか、報告を読めなければ null。
  function previousFindingsOf(report: ReviewReport): number | null {
    if (report.previous === null) return null;
    const row = db
      .select({ report: runs.reviewReport })
      .from(pullRequestReviews)
      .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
      .where(eq(pullRequestReviews.id, report.previous.reviewId))
      .get();
    const stored = parseStoredReviewReport(row?.report ?? null);
    return stored.kind === "report" ? stored.report.findings.length : null;
  }

  // 投稿の候補のレビューを読む。条件に合わない行と、値が正しくない行は、そのレビューだけを外す。
  function readPostable(
    where: {
      readonly statuses: readonly string[];
      readonly postStates: readonly string[];
      readonly workItemId?: string;
    },
    onInvalid: (reviewId: string) => void,
  ): readonly PostableReview[] {
    const rows = db
      .select({
        reviewId: pullRequestReviews.id,
        runId: runs.id,
        workItemId: workItems.id,
        pullRequestId: githubPullRequests.githubNodeId,
        repository: githubPullRequests.repositoryFullName,
        repositoryId: githubPullRequests.repositoryGithubId,
        number: githubPullRequests.number,
        headSha: pullRequestReviews.headSha,
        viewerLogin: pullRequestReviews.viewerLogin,
        mode: pullRequestReviews.mode,
        draftPolicy: pullRequestReviews.draftPolicy,
        readsStarted: pullRequestReviews.readsStarted,
        readsAudited: pullRequestReviews.readsAudited,
        readsTotal: pullRequestReviews.readsTotal,
        readsMatched: pullRequestReviews.readsMatched,
        readsOutside: pullRequestReviews.readsOutside,
        readsUnconfirmed: pullRequestReviews.readsUnconfirmed,
        readsUnknown: pullRequestReviews.readsUnknown,
        changes: pullRequestReviews.changes,
        diffReadFiles: pullRequestReviews.diffReadFiles,
        requestedAt: pullRequestReviews.postRequestedAt,
        reviewReport: runs.reviewReport,
        startedAt: runs.startedAt,
        finishedAt: runs.finishedAt,
        post: pullRequestReviewPosts,
      })
      .from(pullRequestReviews)
      .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
      .innerJoin(workItems, eq(workItems.id, runs.workItemId))
      .innerJoin(
        githubPullRequests,
        eq(githubPullRequests.githubNodeId, pullRequestReviews.githubNodeId),
      )
      .leftJoin(
        pullRequestReviewPosts,
        eq(pullRequestReviewPosts.reviewId, pullRequestReviews.id),
      )
      .where(
        and(
          eq(runs.result, "succeeded"),
          isNotNull(runs.reviewReport),
          isNotNull(runs.finishedAt),
          isNull(workItems.deletedAt),
          inArray(workItems.status, [...where.statuses]),
          isLatestRunOfItem(db),
          // 人が頼んだ投稿は、確認待ちの間だけ書く。タスクを完了にしたら、頼みは取り下げたものとして書かない。
          or(
            isNull(pullRequestReviews.postRequestedAt),
            eq(workItems.status, "reported"),
          ),
          or(
            isNull(pullRequestReviewPosts.id),
            inArray(pullRequestReviewPosts.state, [...where.postStates]),
          ),
          where.workItemId === undefined
            ? undefined
            : eq(workItems.id, where.workItemId),
        ),
      )
      .orderBy(asc(runs.finishedAt), asc(pullRequestReviews.id))
      .all();
    return rows.flatMap((row): PostableReview[] => {
      const { finishedAt } = row;
      const mode = isReviewMode(row.mode) ? row.mode : undefined;
      // 正しくない行は、そのレビューだけを外す。ほかのレビューの投稿を、止めないため。
      try {
        const stored = parseStoredReviewReport(row.reviewReport);
        if (
          stored.kind !== "report" ||
          finishedAt === null ||
          mode === undefined ||
          !isReviewDraft(row.draftPolicy)
        ) {
          return [];
        }
        return [
          {
            reviewId: row.reviewId,
            runId: row.runId,
            workItemId: row.workItemId,
            pullRequestId: row.pullRequestId,
            repository: row.repository,
            repositoryId: row.repositoryId,
            number: row.number,
            headSha: row.headSha,
            viewerLogin: row.viewerLogin,
            mode,
            draftPolicy: row.draftPolicy,
            reads: {
              started: row.readsStarted,
              audited: row.readsAudited,
              reads: row.readsTotal,
              matched: row.readsMatched,
              outside: row.readsOutside,
              unconfirmed: row.readsUnconfirmed,
              unknown: row.readsUnknown,
            },
            unreadFiles: unreadFilesOfRow(row.changes, row.diffReadFiles),
            report: stored.report,
            previousFindings: previousFindingsOf(stored.report),
            startedAt: row.startedAt,
            finishedAt,
            requestedAt: row.requestedAt,
            post: row.post === null ? null : toPost(row.post),
            postId: row.post?.id ?? null,
          },
        ];
      } catch {
        onInvalid(row.reviewId);
        return [];
      }
    });
  }

  return {
    enabledAt(now) {
      return db.transaction(
        (tx) => {
          tx.insert(reviewPosting)
            .values({ id: POSTING_ID, enabledAt: now })
            .onConflictDoNothing()
            .run();
          // 行は、いま足したか、前からある。集計は常に値を返すので、行がなければ、足した時刻になる。
          return tx
            .select({ enabledAt: reviewPosting.enabledAt })
            .from(reviewPosting)
            .where(eq(reviewPosting.id, POSTING_ID))
            .all()
            .reduce((_first, row) => row.enabledAt, now);
        },
        { behavior: "immediate" },
      );
    },

    disable() {
      db.delete(reviewPosting).where(eq(reviewPosting.id, POSTING_ID)).run();
    },

    listPostable(onInvalid) {
      return readPostable(
        {
          statuses: POSTABLE_STATUSES,
          postStates: REVIEW_POST_DUE_STATES,
        },
        onInvalid,
      );
    },

    findRequestable(workItemId) {
      return readPostable(
        {
          statuses: REQUESTABLE_STATUSES,
          postStates: REVIEW_POST_TRANSITIONS.requestPost.from,
          workItemId,
        },
        () => undefined,
      )[0];
    },

    requestPost(reviewId, at, entry) {
      return db.transaction(
        (tx) => {
          const asked = tx
            .select({ id: pullRequestReviews.id })
            .from(pullRequestReviews)
            .where(
              and(
                eq(pullRequestReviews.id, reviewId),
                isNotNull(pullRequestReviews.postRequestedAt),
              ),
            )
            .all();
          const existing = findPost(tx, reviewId);
          if (existing === undefined) {
            if (asked.length > 0) return "already" as const;
          } else if (!isRequestableSkip(toPost(existing))) {
            return "not_requestable" as const;
          } else {
            // 投稿しなかった記録は、見張りが書き直すので、消す。
            tx.delete(pullRequestReviewPosts)
              .where(eq(pullRequestReviewPosts.id, existing.id))
              .run();
          }
          tx.update(pullRequestReviews)
            .set({ postRequestedAt: at, postRequestedEntry: entry })
            .where(eq(pullRequestReviews.id, reviewId))
            .run();
          return "requested" as const;
        },
        { behavior: "immediate" },
      );
    },

    begin(target, at, inline, headMoved) {
      return db.transaction(
        (tx) => {
          const scope = tx
            .select({
              deletedAt: workItems.deletedAt,
              registered: registeredRepository(db),
            })
            .from(pullRequestReviews)
            .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
            .innerJoin(workItems, eq(workItems.id, runs.workItemId))
            .innerJoin(
              githubPullRequests,
              eq(
                githubPullRequests.githubNodeId,
                pullRequestReviews.githubNodeId,
              ),
            )
            .where(eq(pullRequestReviews.id, target.reviewId))
            .get();
          if (scope === undefined || scope.deletedAt !== null) {
            return { kind: "item_deleted" } as const;
          }
          if (!scope.registered) {
            return { kind: "repository_unregistered" } as const;
          }
          const existing = findPost(tx, target.reviewId);
          if (existing === undefined) {
            tx.insert(pullRequestReviewPosts)
              .values({
                id: target.postId,
                reviewId: target.reviewId,
                state: REVIEW_POST_TRANSITIONS.begin.to[0],
                reason: null,
                attempts: attemptsAfterBegin(0),
                draft: false,
                githubReviewId: null,
                githubNodeId: null,
                reviewUrl: null,
                statusState: null,
                commentsRead: false,
                inlineFindings: fromInlineFindings(inline),
                headMoved: headMoved ?? null,
                updatedAt: at,
              })
              .run();
            return { kind: "ok", attempts: attemptsAfterBegin(0) } as const;
          }
          if (!canBeginReviewPost(toPost(existing), at)) {
            return { kind: "taken" } as const;
          }
          const attempts = attemptsAfterBegin(existing.attempts);
          tx.update(pullRequestReviewPosts)
            .set({
              state: REVIEW_POST_TRANSITIONS.begin.to[0],
              reason: null,
              attempts,
              inlineFindings: fromInlineFindings(inline),
              headMoved: headMoved ?? null,
              updatedAt: at,
            })
            .where(eq(pullRequestReviewPosts.id, existing.id))
            .run();
          return { kind: "ok", attempts } as const;
        },
        { behavior: "immediate" },
      );
    },

    settle(target, result, at) {
      return db.transaction(
        (tx) => {
          const existing = findPost(tx, target.reviewId);
          if (existing === undefined) {
            tx.insert(pullRequestReviewPosts)
              .values({
                id: target.postId,
                reviewId: target.reviewId,
                state: result.state,
                reason: result.reason,
                attempts: 0,
                draft: false,
                githubReviewId: null,
                githubNodeId: null,
                reviewUrl: null,
                statusState: null,
                commentsRead: false,
                updatedAt: at,
              })
              .run();
            return true;
          }
          // 書かれていないと言える記録だけを書き換える。状態が読めない行は、書き換えない。
          if (
            !isReviewPostState(existing.state) ||
            !canSettleReviewPost({ state: existing.state })
          ) {
            return false;
          }
          tx.update(pullRequestReviewPosts)
            .set({ state: result.state, reason: result.reason, updatedAt: at })
            .where(eq(pullRequestReviewPosts.id, existing.id))
            .run();
          return true;
        },
        { behavior: "immediate" },
      );
    },

    confirmAbsent(postId, at) {
      update(postId, REVIEW_POST_TRANSITIONS.confirmAbsent.from, {
        state: REVIEW_POST_TRANSITIONS.confirmAbsent.to[0],
        reason: "rejected",
        updatedAt: at,
      });
    },

    release(postId, at) {
      db.transaction(
        (tx) => {
          const row = tx
            .select()
            .from(pullRequestReviewPosts)
            .where(
              and(
                eq(pullRequestReviewPosts.id, postId),
                inArray(pullRequestReviewPosts.state, [
                  ...REVIEW_POST_TRANSITIONS.release.from,
                ]),
              ),
            )
            .get();
          if (row === undefined) {
            throw new Error(`No review post in progress: ${postId}`);
          }
          tx.update(pullRequestReviewPosts)
            .set({
              state: REVIEW_POST_TRANSITIONS.release.to[0],
              reason: null,
              attempts: attemptsAfterRelease(row.attempts),
              updatedAt: at,
            })
            .where(eq(pullRequestReviewPosts.id, postId))
            .run();
        },
        { behavior: "immediate" },
      );
    },

    complete(postId, posted, at) {
      db.transaction(
        (tx) => {
          const updated = tx
            .update(pullRequestReviewPosts)
            .set({
              // 書ける状態は、動きの表(`REVIEW_POST_TRANSITIONS.complete`)が決める。
              state: (posted.draft
                ? "posted_draft"
                : "posted") satisfies ReviewPostTarget<"complete">,
              reason: posted.reason,
              draft: posted.draft,
              githubReviewId: posted.reviewId,
              githubNodeId: posted.nodeId,
              reviewUrl: posted.url,
              statusState: posted.statusDue === true ? "due" : null,
              ...(posted.inline === undefined
                ? {}
                : { inlineFindings: fromInlineFindings(posted.inline) }),
              updatedAt: at,
            })
            .where(
              and(
                eq(pullRequestReviewPosts.id, postId),
                inArray(pullRequestReviewPosts.state, [
                  ...REVIEW_POST_TRANSITIONS.complete.from,
                ]),
              ),
            )
            .returning({ reviewId: pullRequestReviewPosts.reviewId })
            .all();
          const [written] = updated;
          if (written === undefined) {
            throw new Error(`No review post to write the result of: ${postId}`);
          }
          if (posted.supersedesStatus !== true) return;
          // 同じ PR の同じコミットの別の投稿の、成功のステータスを、止める。
          // 付ける予定のものは、取りやめる。付けたものは、保留に書き換える予定にする。
          // 外部キーで、書いた投稿のレビューの行は、必ずある。
          for (const own of tx
            .select({
              githubNodeId: pullRequestReviews.githubNodeId,
              headSha: pullRequestReviews.headSha,
            })
            .from(pullRequestReviews)
            .where(eq(pullRequestReviews.id, written.reviewId))
            .all()) {
            const earlier = tx
              .select({
                id: pullRequestReviewPosts.id,
                statusState: pullRequestReviewPosts.statusState,
              })
              .from(pullRequestReviewPosts)
              .innerJoin(
                pullRequestReviews,
                eq(pullRequestReviews.id, pullRequestReviewPosts.reviewId),
              )
              .where(
                and(
                  eq(pullRequestReviews.githubNodeId, own.githubNodeId),
                  eq(pullRequestReviews.headSha, own.headSha),
                  ne(pullRequestReviewPosts.id, postId),
                  inArray(pullRequestReviewPosts.statusState, [
                    "due",
                    "success",
                  ]),
                ),
              )
              .all();
            for (const row of earlier) {
              tx.update(pullRequestReviewPosts)
                .set({
                  statusState: row.statusState === "due" ? null : "pending_due",
                  updatedAt: at,
                })
                .where(eq(pullRequestReviewPosts.id, row.id))
                .run();
            }
          }
        },
        { behavior: "immediate" },
      );
    },

    expireUnknown(postId, at) {
      update(postId, REVIEW_POST_TRANSITIONS.expireUnknown.from, {
        state: REVIEW_POST_TRANSITIONS.expireUnknown.to[0],
        reason: "unknown_expired",
        updatedAt: at,
      });
    },

    listDrafts(sinceMs) {
      return (
        db
          .select({
            postId: pullRequestReviewPosts.id,
            workItemId: runs.workItemId,
            pullRequestId: pullRequestReviews.githubNodeId,
            repository: githubPullRequests.repositoryFullName,
            number: githubPullRequests.number,
            githubNodeId: pullRequestReviewPosts.githubNodeId,
            requestedAt: pullRequestReviews.postRequestedAt,
          })
          .from(pullRequestReviewPosts)
          .innerJoin(
            pullRequestReviews,
            eq(pullRequestReviews.id, pullRequestReviewPosts.reviewId),
          )
          .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
          .innerJoin(
            githubPullRequests,
            eq(
              githubPullRequests.githubNodeId,
              pullRequestReviews.githubNodeId,
            ),
          )
          .where(
            and(
              eq(pullRequestReviewPosts.state, "posted_draft"),
              isNotNull(pullRequestReviewPosts.githubNodeId),
              gte(pullRequestReviewPosts.updatedAt, new Date(sinceMs)),
            ),
          )
          .orderBy(asc(pullRequestReviewPosts.updatedAt))
          .all()
          // 問い合わせが、ID を持つ行だけを選ぶ。型を文字列にするために読み替える。
          .map(({ requestedAt, ...row }) => ({
            ...row,
            githubNodeId: String(row.githubNodeId),
            requested: requestedAt !== null,
          }))
      );
    },

    markDraftSubmitted(postId, at) {
      update(postId, REVIEW_POST_TRANSITIONS.markDraftSubmitted.from, {
        state: REVIEW_POST_TRANSITIONS.markDraftSubmitted.to[0],
        draft: false,
        updatedAt: at,
      });
    },

    markDraftDiscarded(postId, at) {
      update(postId, REVIEW_POST_TRANSITIONS.markDraftDiscarded.from, {
        state: REVIEW_POST_TRANSITIONS.markDraftDiscarded.to[0],
        updatedAt: at,
      });
    },

    listStatusDue() {
      return db
        .select({
          postId: pullRequestReviewPosts.id,
          repository: githubPullRequests.repositoryFullName,
          sha: pullRequestReviews.headSha,
          statusState: pullRequestReviewPosts.statusState,
          since: pullRequestReviewPosts.updatedAt,
          requestedAt: pullRequestReviews.postRequestedAt,
        })
        .from(pullRequestReviewPosts)
        .innerJoin(
          pullRequestReviews,
          eq(pullRequestReviews.id, pullRequestReviewPosts.reviewId),
        )
        .innerJoin(
          githubPullRequests,
          eq(githubPullRequests.githubNodeId, pullRequestReviews.githubNodeId),
        )
        .where(
          inArray(pullRequestReviewPosts.statusState, ["due", "pending_due"]),
        )
        .orderBy(asc(pullRequestReviewPosts.updatedAt))
        .all()
        .map((row) => ({
          postId: row.postId,
          repository: row.repository,
          sha: row.sha,
          kind:
            row.statusState === "due"
              ? ("success" as const)
              : ("pending" as const),
          sinceMs: row.since.getTime(),
          requested: row.requestedAt !== null,
        }));
    },

    hasNewerFindings(postId) {
      const own = db
        .select({
          reviewId: pullRequestReviews.id,
          githubNodeId: pullRequestReviews.githubNodeId,
          headSha: pullRequestReviews.headSha,
          createdAt: pullRequestReviews.createdAt,
        })
        .from(pullRequestReviewPosts)
        .innerJoin(
          pullRequestReviews,
          eq(pullRequestReviews.id, pullRequestReviewPosts.reviewId),
        )
        .where(eq(pullRequestReviewPosts.id, postId))
        .get();
      if (own === undefined) return false;
      return db
        .select({ report: runs.reviewReport })
        .from(pullRequestReviews)
        .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
        .where(
          and(
            eq(pullRequestReviews.githubNodeId, own.githubNodeId),
            eq(pullRequestReviews.headSha, own.headSha),
            ne(pullRequestReviews.id, own.reviewId),
            eq(runs.result, "succeeded"),
            isNotNull(runs.reviewReport),
            or(
              gt(pullRequestReviews.createdAt, own.createdAt),
              and(
                eq(pullRequestReviews.createdAt, own.createdAt),
                gt(pullRequestReviews.id, own.reviewId),
              ),
            ),
          ),
        )
        .all()
        .some((row) => {
          // 読めない報告は、指摘があるものとして扱う。成功を付けない方に倒す。
          // 形にならなかった報告(指摘が平文にある)と、長さで切った報告(指摘が落ちたかもしれない)も、同じである。
          const stored = parseStoredReviewReport(row.report);
          return (
            stored.kind !== "report" ||
            stored.report.findings.length > 0 ||
            stored.report.unstructured ||
            stored.report.truncated
          );
        });
    },

    recordComments(postId, comments, unobserved = false) {
      db.transaction(
        (tx) => {
          // 外部キーで、投稿の行は必ずある。
          const row = tx
            .select({
              inline: pullRequestReviewPosts.inlineFindings,
              commentsRead: pullRequestReviewPosts.commentsRead,
            })
            .from(pullRequestReviewPosts)
            .where(eq(pullRequestReviewPosts.id, postId))
            .get();
          const plan = toInlineFindings(row?.inline ?? null);
          const read = comments ?? [];
          const matched = matchInlineComments(plan, postId, read);
          // 結果を見ていない投稿が、読み切って、行のコメントが1件もないのに、控えが指摘を持つ。レビューは、本文だけに書かれている。
          // 結果を見た投稿の控えは、渡したものを表す。読み戻しの遅れで、書き直さない。
          const bodyOnly =
            unobserved &&
            comments !== null &&
            comments.length === 0 &&
            row?.commentsRead === false &&
            plan !== null &&
            plan.length > 0;
          for (const comment of read) {
            tx.insert(pullRequestReviewComments)
              .values({
                githubNodeId: comment.nodeId,
                postId,
                findingIndex: matched.get(comment.nodeId) ?? null,
              })
              .onConflictDoNothing()
              .run();
          }
          tx.update(pullRequestReviewPosts)
            .set({
              commentsRead: true,
              ...(bodyOnly ? { inlineFindings: fromInlineFindings([]) } : {}),
            })
            .where(eq(pullRequestReviewPosts.id, postId))
            .run();
        },
        { behavior: "immediate" },
      );
    },

    listUnreadComments() {
      return (
        db
          .select({
            postId: pullRequestReviewPosts.id,
            repository: githubPullRequests.repositoryFullName,
            number: githubPullRequests.number,
            githubReviewId: pullRequestReviewPosts.githubReviewId,
            requestedAt: pullRequestReviews.postRequestedAt,
          })
          .from(pullRequestReviewPosts)
          .innerJoin(
            pullRequestReviews,
            eq(pullRequestReviews.id, pullRequestReviewPosts.reviewId),
          )
          .innerJoin(
            githubPullRequests,
            eq(
              githubPullRequests.githubNodeId,
              pullRequestReviews.githubNodeId,
            ),
          )
          .where(
            and(
              inArray(pullRequestReviewPosts.state, ["posted", "posted_draft"]),
              eq(pullRequestReviewPosts.commentsRead, false),
              isNotNull(pullRequestReviewPosts.githubReviewId),
            ),
          )
          .orderBy(asc(pullRequestReviewPosts.updatedAt))
          .all()
          // 問い合わせが、ID を持つ行だけを選ぶ。型を整数にするために読み替える。
          .map(({ requestedAt, ...row }) => ({
            ...row,
            githubReviewId: Number(row.githubReviewId),
            requested: requestedAt !== null,
          }))
      );
    },

    fail(postId, reason, at, options) {
      db.transaction(
        (tx) => {
          const row = tx
            .select()
            .from(pullRequestReviewPosts)
            .where(
              and(
                eq(pullRequestReviewPosts.id, postId),
                inArray(pullRequestReviewPosts.state, [
                  ...REVIEW_POST_TRANSITIONS.fail.from,
                ]),
              ),
            )
            .get();
          if (row === undefined) {
            throw new Error(`No review post in progress: ${postId}`);
          }
          const [failed, unknown] = REVIEW_POST_TRANSITIONS.fail.to;
          tx.update(pullRequestReviewPosts)
            .set({
              state: reason === "unknown_outcome" ? unknown : failed,
              reason,
              attempts: attemptsAfterPostFailure(row.attempts, reason, options),
              updatedAt: at,
            })
            .where(eq(pullRequestReviewPosts.id, postId))
            .run();
        },
        { behavior: "immediate" },
      );
    },

    recordStatus(postId, status: ReviewStatusState | null) {
      db.update(pullRequestReviewPosts)
        .set({ statusState: status })
        .where(eq(pullRequestReviewPosts.id, postId))
        .run();
    },

    abandonStale(beforeMs, at) {
      return db
        .update(pullRequestReviewPosts)
        .set({
          state: REVIEW_POST_TRANSITIONS.abandonStale.to[0],
          reason: "unknown_outcome",
          updatedAt: at,
        })
        .where(
          and(
            inArray(pullRequestReviewPosts.state, [
              ...REVIEW_POST_TRANSITIONS.abandonStale.from,
            ]),
            lt(pullRequestReviewPosts.updatedAt, new Date(beforeMs)),
          ),
        )
        .returning({ id: pullRequestReviewPosts.id })
        .all().length;
    },

    listByWorkItem(workItemId) {
      const views = new Map<string, ReviewPostView>();
      const rows = db
        .select({
          runId: runs.id,
          reviewId: pullRequestReviews.id,
          pullRequestId: pullRequestReviews.githubNodeId,
          mode: pullRequestReviews.mode,
          trigger: pullRequestReviews.trigger,
          readsStarted: pullRequestReviews.readsStarted,
          readsAudited: pullRequestReviews.readsAudited,
          readsTotal: pullRequestReviews.readsTotal,
          readsMatched: pullRequestReviews.readsMatched,
          readsOutside: pullRequestReviews.readsOutside,
          readsUnconfirmed: pullRequestReviews.readsUnconfirmed,
          readsUnknown: pullRequestReviews.readsUnknown,
          changes: pullRequestReviews.changes,
          diffReadFiles: pullRequestReviews.diffReadFiles,
          requestedAt: pullRequestReviews.postRequestedAt,
          requestedEntry: pullRequestReviews.postRequestedEntry,
          post: pullRequestReviewPosts,
        })
        .from(pullRequestReviews)
        .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
        .leftJoin(
          pullRequestReviewPosts,
          eq(pullRequestReviewPosts.reviewId, pullRequestReviews.id),
        )
        .where(eq(runs.workItemId, workItemId))
        .all();
      // 同じ PR の、すべてのレビューを古い順に。1つ前のレビューと、返信を受けた再レビューの連なりを、数えるため。
      // PR ごとに1回だけ読み、覚える。
      const sequences = new Map<
        string,
        readonly { id: string; trigger: string; headSha: string }[]
      >();
      const sequenceOf = (pullRequestId: string) => {
        const known = sequences.get(pullRequestId);
        if (known !== undefined) return known;
        const read = db
          .select({
            id: pullRequestReviews.id,
            trigger: pullRequestReviews.trigger,
            headSha: pullRequestReviews.headSha,
          })
          .from(pullRequestReviews)
          .where(eq(pullRequestReviews.githubNodeId, pullRequestId))
          .orderBy(
            asc(pullRequestReviews.createdAt),
            asc(pullRequestReviews.id),
          )
          .all();
        sequences.set(pullRequestId, read);
        return read;
      };
      for (const row of rows) {
        const mode = isReviewMode(row.mode) ? row.mode : undefined;
        // 方式かきっかけが読めない行は、ほかの実行を読めなくしないよう、飛ばす。
        if (mode === undefined || !isReviewTrigger(row.trigger)) continue;
        const sequence = sequenceOf(row.pullRequestId);
        const index = sequence.findIndex(
          (review) => review.id === row.reviewId,
        );
        const triggers = sequence
          .slice(0, index + 1)
          .toReversed()
          .flatMap((review) =>
            isReviewTrigger(review.trigger) ? [review.trigger] : [],
          );
        views.set(row.runId, {
          trigger: row.trigger,
          followsHeadSha: sequence[index - 1]?.headSha ?? null,
          replyStreak: replyStreak(triggers),
          // 行のコメントの ID は、読み戻し終えるまで書かれない。それまでは、数えられない。
          lineComments:
            row.post === null || !row.post.commentsRead
              ? null
              : db
                  .select({ id: pullRequestReviewComments.githubNodeId })
                  .from(pullRequestReviewComments)
                  .where(eq(pullRequestReviewComments.postId, row.post.id))
                  .all().length,
          post: row.post === null ? null : toPost(row.post),
          requested: row.requestedAt !== null,
          requestedEntry: storedDecisionEntry(row.requestedEntry),
          mode,
          reads: {
            started: row.readsStarted,
            audited: row.readsAudited,
            reads: row.readsTotal,
            matched: row.readsMatched,
            outside: row.readsOutside,
            unconfirmed: row.readsUnconfirmed,
            unknown: row.readsUnknown,
          },
          unreadFiles: unreadFilesOfRow(row.changes, row.diffReadFiles),
        });
      }
      return views;
    },

    factoryNodeIds(pullRequestId) {
      const comments = db
        .select({ id: pullRequestReviewComments.githubNodeId })
        .from(pullRequestReviewComments)
        .innerJoin(
          pullRequestReviewPosts,
          eq(pullRequestReviewPosts.id, pullRequestReviewComments.postId),
        )
        .innerJoin(
          pullRequestReviews,
          eq(pullRequestReviews.id, pullRequestReviewPosts.reviewId),
        )
        .where(eq(pullRequestReviews.githubNodeId, pullRequestId))
        .all();
      const reviews = db
        .select({ id: pullRequestReviewPosts.githubNodeId })
        .from(pullRequestReviewPosts)
        .innerJoin(
          pullRequestReviews,
          eq(pullRequestReviews.id, pullRequestReviewPosts.reviewId),
        )
        .where(
          and(
            eq(pullRequestReviews.githubNodeId, pullRequestId),
            isNotNull(pullRequestReviewPosts.githubNodeId),
          ),
        )
        .all();
      // 問い合わせが、ID を持つ行だけを選ぶ。型を文字列にするために読み替える。
      return new Set([...comments, ...reviews].map(({ id }) => String(id)));
    },
  };
}
