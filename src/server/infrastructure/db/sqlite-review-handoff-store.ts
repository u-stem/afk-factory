import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
} from "drizzle-orm";

import type {
  HandoffRecord,
  HandOffResult,
  ReviewHandoffStore,
  UndecidedRead,
} from "@/server/application/ports/review-handoff-store";
import {
  FINDING_ENTRY_KINDS,
  type FindingPlacement,
  findingPlacementOf,
  isChangeRequestEntryKind,
} from "@/server/domain/change-request";
import { isOneOf } from "@/server/domain/is-one-of";
import {
  findingFixRoundsBefore,
  isReviewTrigger,
  type ReviewTrigger,
} from "@/server/domain/pull-request-review";
import {
  type HandoffRefusal,
  isHandoffOutcome,
} from "@/server/domain/review-handoff";
import { isReviewPostState } from "@/server/domain/review-post";
import { ENDED_ORIGIN_STATUSES } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  githubPullRequests,
  pullRequestReviewPosts,
  pullRequestReviews,
  reviewFindingHandoffs,
  reviewHandoffs,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";
import {
  appendEntries,
  entryKindsOf,
  insertRequest,
  queuedFindingEntryIds,
  removeEntries,
} from "@/server/infrastructure/db/sqlite-change-request-repository";
import { detachCiFix } from "@/server/infrastructure/db/sqlite-ci-repair-store";
import {
  ALLOWED_MODE,
  isTrustedChain,
  notFromViewer,
} from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import {
  isLatestRunOfItem,
  readLastPushedSha,
} from "@/server/infrastructure/db/sqlite-run-repository";
import { parseStoredReviewReport } from "@/server/infrastructure/review-report";

// 指摘を渡す判断に進めるレビューのタスクの状態。完了と中止は、渡さない理由(`review_closed`)を書くために含める。
const CANDIDATE_STATUSES = ["reported", "done", "canceled"] as const;

const HANDED_OFF = "handed_off";

// 並んでいる依頼に、指摘をどう置くか。知らない種別の中身があれば、差し替えも足しもせずに待つ。
function placementIn(
  entries: readonly { readonly kind: string }[],
): FindingPlacement {
  const known = entries.flatMap(({ kind }) =>
    isChangeRequestEntryKind(kind) ? [{ kind }] : [],
  );
  return known.length === entries.length ? findingPlacementOf(known) : "wait";
}

// 同じ PR のレビューを、新しい順に並べたもの。各行は、指摘を渡したかを持つ。
type PullRequestReview = {
  readonly id: string;
  readonly runId: string;
  readonly allowedMode: string;
  readonly trigger: ReviewTrigger;
  readonly previousReviewId: string | null;
  readonly handedOff: boolean;
};

function reviewsOf(
  source: Pick<AppDatabase, "select">,
  pullRequestId: string,
): PullRequestReview[] {
  return source
    .select({
      id: pullRequestReviews.id,
      runId: pullRequestReviews.runId,
      allowedMode: ALLOWED_MODE,
      trigger: pullRequestReviews.trigger,
      previousReviewId: pullRequestReviews.previousReviewId,
      outcome: reviewHandoffs.outcome,
    })
    .from(pullRequestReviews)
    .leftJoin(
      reviewHandoffs,
      eq(reviewHandoffs.runId, pullRequestReviews.runId),
    )
    .where(eq(pullRequestReviews.githubNodeId, pullRequestId))
    .orderBy(desc(pullRequestReviews.createdAt), desc(pullRequestReviews.id))
    .all()
    .map((row) => {
      // きっかけは DB では検査しない文字列なので、読み戻すときに確かめる。
      if (!isReviewTrigger(row.trigger)) {
        throw new Error(
          `Invalid pull request review row ${row.id}: trigger invalid_value`,
        );
      }
      return {
        id: row.id,
        runId: row.runId,
        allowedMode: row.allowedMode,
        trigger: row.trigger,
        previousReviewId: row.previousReviewId,
        handedOff: row.outcome === HANDED_OFF,
      };
    });
}

// この実行のレビューから先(前のレビュー)へ、新しい順に並べたもの。先頭がこの実行。この実行の記録がなければ空(記録のない実行は、候補にならない)。
// 連なりを信頼できるかと、渡した回数は、この実行を除いた前のレビューから決める。この実行は、まだ判断していない。
function chainFrom(
  reviews: readonly PullRequestReview[],
  runId: string,
): PullRequestReview[] {
  const own = reviews.findIndex((review) => review.runId === runId);
  return own === -1 ? [] : reviews.slice(own);
}

// 判断は DB では検査しない文字列なので、読み戻すときに確かめる。
function toRecord(row: typeof reviewHandoffs.$inferSelect): HandoffRecord {
  if (!isHandoffOutcome(row.outcome)) {
    throw new Error(
      `Invalid review handoff row ${row.runId}: outcome invalid_value`,
    );
  }
  return {
    outcome: row.outcome,
    findingCount: row.findingCount,
    decidedAt: row.decidedAt,
  };
}

/**
 * SQLite に保存する `ReviewHandoffStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns レビューの指摘を渡す判断と書き込みの保存先。
 */
export function createSqliteReviewHandoffStore(
  db: AppDatabase,
): ReviewHandoffStore {
  // 判断していない実行を読む。`only` があれば、その実行だけ。値が正しくない行は、その行だけ `invalid` にする。
  function readUndecided(only?: string): UndecidedRead[] {
    const rows = db
      .select({
        runId: runs.id,
        reviewItemId: workItems.id,
        pullRequestId: githubPullRequests.githubNodeId,
        repository: githubPullRequests.repositoryFullName,
        repositoryId: githubPullRequests.repositoryGithubId,
        number: githubPullRequests.number,
        url: githubPullRequests.url,
        reviewReport: runs.reviewReport,
        // 条件(`isNotNull`)で、終わった時刻は必ずある。
        finishedAt: sql<number>`${runs.finishedAt}`,
        postState: pullRequestReviewPosts.state,
        postRequestedAt: pullRequestReviews.postRequestedAt,
      })
      .from(runs)
      .innerJoin(workItems, eq(workItems.id, runs.workItemId))
      .innerJoin(pullRequestReviews, eq(pullRequestReviews.runId, runs.id))
      .innerJoin(
        githubPullRequests,
        eq(githubPullRequests.githubNodeId, pullRequestReviews.githubNodeId),
      )
      .leftJoin(
        pullRequestReviewPosts,
        eq(pullRequestReviewPosts.reviewId, pullRequestReviews.id),
      )
      .leftJoin(reviewHandoffs, eq(reviewHandoffs.runId, runs.id))
      .where(
        and(
          eq(runs.result, "succeeded"),
          isNotNull(runs.reviewReport),
          isNotNull(runs.finishedAt),
          isNull(workItems.deletedAt),
          inArray(workItems.status, [...CANDIDATE_STATUSES]),
          isLatestRunOfItem(db),
          isNull(reviewHandoffs.runId),
          only === undefined ? undefined : eq(runs.id, only),
        ),
      )
      .orderBy(asc(runs.finishedAt), asc(runs.id))
      .all();
    return rows.map((row): UndecidedRead => {
      try {
        if (row.postState !== null && !isReviewPostState(row.postState)) {
          throw new Error(
            `Invalid pull request review post row of run ${row.runId}: state invalid_value`,
          );
        }
        const stored = parseStoredReviewReport(row.reviewReport);
        const report = stored.kind === "report" ? stored.report : null;
        const chain = chainFrom(reviewsOf(db, row.pullRequestId), row.runId);
        return {
          kind: "candidate",
          candidate: {
            runId: row.runId,
            reviewItemId: row.reviewItemId,
            pullRequest: {
              id: row.pullRequestId,
              repository: row.repository,
              repositoryId: row.repositoryId,
              number: row.number,
              url: row.url,
            },
            report,
            findingCount: report?.findings.length ?? 0,
            trusted: isTrustedChain(
              chain,
              notFromViewer(db, row.pullRequestId),
            ),
            allowedMode:
              chain[0]?.allowedMode === "executing" ? "executing" : "read_only",
            post: row.postState,
            postRequested: row.postRequestedAt !== null,
            finishedAt: new Date(row.finishedAt),
            rounds: findingFixRoundsBefore(chain),
          },
        };
      } catch (error) {
        return { kind: "invalid", runId: row.runId, error };
      }
    });
  }

  return {
    listUndecided: () => readUndecided(),

    findUndecided(runId) {
      const read = readUndecided(runId)[0];
      if (read?.kind === "invalid") throw read.error;
      return read?.candidate;
    },

    refuse(runId, reason, findingCount, at) {
      return (
        db
          .insert(reviewHandoffs)
          .values({ runId, outcome: reason, findingCount, decidedAt: at })
          .onConflictDoNothing()
          .returning({ runId: reviewHandoffs.runId })
          .all().length > 0
      );
    },

    handOff(input) {
      // 確かめと書き込みを、1つのトランザクションにする。待つ間に、元のタスクや依頼が動いたかもしれない。
      return db.transaction(
        (tx): HandOffResult => {
          const decided = tx
            .select({ runId: reviewHandoffs.runId })
            .from(reviewHandoffs)
            .where(eq(reviewHandoffs.runId, input.runId))
            .get();
          if (decided !== undefined) return { kind: "already" };
          const refuse = (reason: HandoffRefusal): HandOffResult => {
            tx.insert(reviewHandoffs)
              .values({
                runId: input.runId,
                outcome: reason,
                findingCount: input.entries.length,
                decidedAt: input.at,
              })
              .run();
            return { kind: "refused", reason };
          };
          const origin = tx
            .select({ status: workItems.status })
            .from(workItems)
            .where(
              and(
                eq(workItems.id, input.workItemId),
                isNull(workItems.deletedAt),
              ),
            )
            .get();
          if (origin === undefined) return refuse("origin_not_in_review");
          // 確認待ちでない間は待つ。終わったタスクは、待っても受けないので、理由を書く。
          if (origin.status !== "in_review") {
            return isOneOf(ENDED_ORIGIN_STATUSES, origin.status)
              ? refuse("origin_not_in_review")
              : { kind: "waiting" };
          }
          const queued = tx
            .select({
              id: changeRequests.id,
              originRunId: changeRequests.originRunId,
            })
            .from(changeRequests)
            .where(
              and(
                eq(changeRequests.workItemId, input.workItemId),
                isNull(changeRequests.runId),
                isNull(changeRequests.withdrawnAt),
              ),
            )
            .get();
          if (
            queued !== undefined &&
            queued.originRunId !== input.originRunId
          ) {
            return refuse("not_current_pull_request");
          }
          if (
            readLastPushedSha(tx, input.originRunId) !== input.reviewedHeadSha
          ) {
            return refuse("head_moved");
          }
          const rounds = findingFixRoundsBefore(
            chainFrom(reviewsOf(tx, input.pullRequestId), input.runId),
          );
          if (rounds >= input.roundLimit) return refuse("limit_reached");
          const queuedEntries =
            queued === undefined ? [] : entryKindsOf(tx, queued.id);
          const placement = placementIn(queuedEntries);
          // 待つのは、依頼が始まるか取り下げられるまで、先頭が動くまで、期間を過ぎるまでである。
          if (placement === "wait") return { kind: "waiting" };
          const swaps = placement === "replace";
          // 同じ版の、前のレビューの指摘は、差し替える。空きは、消した後の数で決める。
          const replaced =
            queued === undefined
              ? []
              : swaps
                ? queuedEntries.map((entry) => entry.id)
                : queuedFindingEntryIds(tx, queued.id, input.reviewedHeadSha);
          const existing =
            queued === undefined
              ? 0
              : tx
                  .select({ total: count() })
                  .from(changeRequestEntries)
                  .where(eq(changeRequestEntries.changeRequestId, queued.id))
                  .all()
                  .reduce((sum, row) => sum + row.total, 0);
          // 空きがなければ、待つ。人が依頼を始めるか取り下げれば、空く。持ち越す中身は、新しい依頼と、差し替えた依頼の先頭に置くので、数に入れる。
          const carried = queued === undefined || swaps ? input.carried : [];
          if (
            existing - replaced.length + carried.length + input.entries.length >
            input.maxEntries
          ) {
            return { kind: "waiting" };
          }
          tx.insert(reviewHandoffs)
            .values({
              runId: input.runId,
              outcome: HANDED_OFF,
              findingCount: input.entries.length,
              decidedAt: input.at,
            })
            .run();
          if (queued !== undefined) {
            removeEntries(tx, replaced);
            appendEntries(tx, queued.id, [...carried, ...input.entries]);
            if (!swaps) return { kind: "appended" };
            // 落ちた CI の修正の依頼だったなら、失敗を見つけた所に戻す。指摘の修正の後も落ちれば、見つけ直すため。
            detachCiFix(tx, queued.id);
            return { kind: "replaced" };
          }
          insertRequest(tx, {
            id: input.newRequestId,
            workItemId: input.workItemId,
            originRunId: input.originRunId,
            requestedAt: input.at,
            entries: [...carried, ...input.entries],
          });
          return { kind: "created" };
        },
        { behavior: "immediate" },
      );
    },

    listQueuedFindingRequests() {
      // 実行を始めておらず、取り下げておらず、指摘以外の中身を1件も持たない依頼。
      const findingOnly = and(
        isNull(changeRequests.runId),
        isNull(changeRequests.withdrawnAt),
        sql`not exists (select 1 from change_request_entries as e where e.change_request_id = ${changeRequests.id} and e.kind not in (${sql.join(
          FINDING_ENTRY_KINDS.map((kind) => sql`${kind}`),
          sql`, `,
        )}))`,
        sql`exists (select 1 from change_request_entries as e where e.change_request_id = ${changeRequests.id})`,
      );
      const found = db
        .select({
          requestId: changeRequests.id,
          reviewItemId: runs.workItemId,
          pullRequestId: githubPullRequests.githubNodeId,
          number: githubPullRequests.number,
          url: githubPullRequests.url,
          repository: githubPullRequests.repositoryFullName,
        })
        .from(changeRequests)
        .innerJoin(
          changeRequestEntries,
          eq(changeRequestEntries.changeRequestId, changeRequests.id),
        )
        .innerJoin(
          reviewFindingHandoffs,
          eq(reviewFindingHandoffs.entryId, changeRequestEntries.id),
        )
        .innerJoin(runs, eq(runs.id, reviewFindingHandoffs.reviewRunId))
        .innerJoin(pullRequestReviews, eq(pullRequestReviews.runId, runs.id))
        .innerJoin(
          githubPullRequests,
          eq(githubPullRequests.githubNodeId, pullRequestReviews.githubNodeId),
        )
        .where(findingOnly)
        .groupBy(changeRequests.id)
        .orderBy(asc(changeRequests.requestedAt), asc(changeRequests.id))
        .all()
        .map((row) => ({
          requestId: row.requestId,
          reviewItemId: row.reviewItemId,
          pullRequest: {
            id: row.pullRequestId,
            number: row.number,
            url: row.url,
            repository: row.repository,
          },
        }));
      // 指摘を書いたレビューの実行が消えた依頼は、PR を引けない。黙って残さないよう、PR なしで返す。
      const foundIds = new Set(found.map((row) => row.requestId));
      const unresolved = db
        .select({ requestId: changeRequests.id })
        .from(changeRequests)
        .where(findingOnly)
        .orderBy(asc(changeRequests.requestedAt), asc(changeRequests.id))
        .all()
        .filter((row) => !foundIds.has(row.requestId))
        .map((row) => ({
          requestId: row.requestId,
          reviewItemId: null,
          pullRequest: null,
        }));
      return [...found, ...unresolved];
    },

    findByRunId(runId) {
      const row = db
        .select()
        .from(reviewHandoffs)
        .where(eq(reviewHandoffs.runId, runId))
        .get();
      return row === undefined ? undefined : toRecord(row);
    },

    listByWorkItem(workItemId) {
      return new Map(
        db
          .select({ handoff: reviewHandoffs })
          .from(reviewHandoffs)
          .innerJoin(runs, eq(runs.id, reviewHandoffs.runId))
          .where(eq(runs.workItemId, workItemId))
          .all()
          .map(({ handoff }) => [handoff.runId, toRecord(handoff)] as const),
      );
    },
  };
}
