import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  not,
  sql,
} from "drizzle-orm";

import type {
  PullRequestIntakeStore,
  PullRequestRecord,
  RelabelOutcome,
  ReportedReviewItem,
  ReviewItemOfPullRequest,
  UnstartedReviewItem,
} from "@/server/application/ports/pull-request-intake-store";
import {
  isIssueDisposition,
  type IssueDisposition,
} from "@/server/domain/issue-intake";
import { isPullRequestDeclineReason } from "@/server/domain/pull-request-intake";
import type { ReviewTrigger } from "@/server/domain/pull-request-review";
import {
  MAX_REVIEW_POST_ATTEMPTS,
  type ReviewPostState,
} from "@/server/domain/review-post";
import type { WorkItemStatus } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";
import { dropUntiedReviewReplies } from "@/server/infrastructure/db/drop-untied-review-replies";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  githubPullRequests,
  products,
  pullRequestReviewPosts,
  pullRequestReviews,
  repositories,
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import {
  insertWorkItem,
  recordStatusChange,
} from "@/server/infrastructure/db/sqlite-work-item-repository";
import { parseStoredReviewReport } from "@/server/infrastructure/review-report";

// 記録に書く扱い。値は domain が決める。
const ADDED: IssueDisposition = "added";
const DECLINED: IssueDisposition = "declined";

// 記録に書くきっかけ。値は domain が決める(`ReviewTrigger`)。
const LABEL_TRIGGER: ReviewTrigger = "label";

// PR が閉じられたための中止と、新しい項目が同じ PR をレビューしているための中止の、履歴の理由。値は domain が決める(`StatusChangeReason`)。
const PR_CLOSED: StatusChangeReason = "pr_closed";

// 再レビューを始めた、履歴の理由と、受け取り待ちの印。値は domain が決める(`StatusChangeReason`、`ReviewTrigger`)。
const REREVIEW: StatusChangeReason = "rereview";
const RELABEL_TRIGGER: ReviewTrigger = "relabel";
const FIX_TRIGGER: ReviewTrigger = "fix";

// 同意を書き換えてよい項目の状態。値は domain が決める(`WorkItemStatus`)。
const RENEWABLE_STATUSES: readonly WorkItemStatus[] = [
  "todo",
  "on_hold",
  "failed",
  "canceled",
];

// 投稿が片付いている状態。値は domain が決める(`ReviewPostState`)。
const SETTLED_POST_STATES: readonly ReviewPostState[] = [
  "posted",
  "posted_draft",
  "held",
  "skipped",
  "discarded",
];

// 1回の問い合わせに渡す ID の数。SQLite の変数の上限に、余裕を持って収める。
const FIND_CHUNK = 500;

type Row = typeof githubPullRequests.$inferSelect;

function invalid(row: Row, field: string): never {
  throw new Error(
    `Invalid github pull request row ${row.githubNodeId}: ${field} invalid_value`,
  );
}

// 読み戻した行の、扱いと理由が正しいかを確かめる。CHECK 制約を付けない代わりの、読み戻しの確かめ。
// 断った行は、理由を持つ。
function toRecord(row: Row): PullRequestRecord {
  const { disposition, declineReason, triggeredAt, workItemId } = row;
  if (!isIssueDisposition(disposition)) return invalid(row, "disposition");
  if (declineReason === null) {
    if (disposition === DECLINED) return invalid(row, "declineReason");
    return { disposition, declineReason, triggeredAt, workItemId };
  }
  if (!isPullRequestDeclineReason(declineReason)) {
    return invalid(row, "declineReason");
  }
  return { disposition, declineReason, triggeredAt, workItemId };
}

/**
 * PR のリポジトリが、今も、生きているプロダクトに登録されているかの条件を作る。`github_pull_requests` を引く問い合わせの中で使う。
 *
 * GitHub の ID で見分ける。外したリポジトリと、消したプロダクトの PR には、中止もしない。
 * ID を持たない登録の行は、見分けられないので、合わない。
 *
 * @param db `openDatabase` で開いた接続。
 */
export function registeredRepository(db: AppDatabase) {
  return exists(
    db
      .select({ id: repositories.id })
      .from(repositories)
      .innerJoin(products, eq(products.id, repositories.productId))
      .where(
        and(
          eq(repositories.githubId, githubPullRequests.repositoryGithubId),
          isNull(products.deletedAt),
        ),
      ),
  );
}

// 項目の、最も新しいレビューの投稿が、片付いているか。記録がなければ、書くものがないので、片付いている。
// 保存した報告を読み戻せないレビューも、片付いている。投稿の候補にならず、投稿の記録が、いつまでもできないため。
function isPostSettled(
  tx: Pick<AppDatabase, "select">,
  workItemId: string,
): boolean {
  const latest = tx
    .select({
      reviewReport: runs.reviewReport,
      state: pullRequestReviewPosts.state,
      reason: pullRequestReviewPosts.reason,
      attempts: pullRequestReviewPosts.attempts,
    })
    .from(pullRequestReviews)
    .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
    .leftJoin(
      pullRequestReviewPosts,
      eq(pullRequestReviewPosts.reviewId, pullRequestReviews.id),
    )
    .where(eq(runs.workItemId, workItemId))
    .orderBy(desc(pullRequestReviews.createdAt), desc(pullRequestReviews.id))
    .get();
  if (latest === undefined) return true;
  if (parseStoredReviewReport(latest.reviewReport).kind !== "report") {
    return true;
  }
  if (latest.state === null || latest.attempts === null) return false;
  if (SETTLED_POST_STATES.some((state) => state === latest.state)) return true;
  // もう試さない投稿(`isFinalReviewPost`)。
  if (latest.state === "unknown") return latest.reason === "unknown_expired";
  return (
    latest.state === "failed" &&
    latest.reason !== "rate_limited" &&
    latest.attempts >= MAX_REVIEW_POST_ATTEMPTS
  );
}

/**
 * SQLite に保存する `PullRequestIntakeStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns PR の扱いの保存先。
 */
export function createSqlitePullRequestIntakeStore(
  db: AppDatabase,
): PullRequestIntakeStore {
  const registered = () => registeredRepository(db);

  return {
    findRecords(ids) {
      const records = new Map<string, PullRequestRecord>();
      for (let start = 0; start < ids.length; start += FIND_CHUNK) {
        const rows = db
          .select()
          .from(githubPullRequests)
          .where(
            inArray(
              githubPullRequests.githubNodeId,
              ids.slice(start, start + FIND_CHUNK),
            ),
          )
          .all();
        for (const row of rows) records.set(row.githubNodeId, toRecord(row));
      }
      return records;
    },

    findByWorkItem(workItemId) {
      const columns = {
        id: githubPullRequests.githubNodeId,
        repository: githubPullRequests.repositoryFullName,
        repositoryId: githubPullRequests.repositoryGithubId,
        number: githubPullRequests.number,
        url: githubPullRequests.url,
        headShaAtLabel: githubPullRequests.headShaAtLabel,
      };
      // 受け取り待ちのきっかけは、DB では検査しない文字列なので、読み戻すときに確かめる。
      const pending = (trigger: string | null) => {
        if (trigger === null) return null;
        if (trigger === "reply" || trigger === "relabel" || trigger === "fix") {
          return trigger;
        }
        throw new Error(
          `Invalid github pull request row for the work item ${workItemId}: rereviewTrigger invalid_value`,
        );
      };
      const current = db
        .select({
          ...columns,
          rereviewTrigger: githubPullRequests.rereviewTrigger,
          relabelPendingAt: githubPullRequests.relabelPendingAt,
        })
        .from(githubPullRequests)
        .where(eq(githubPullRequests.workItemId, workItemId))
        .get();
      if (current !== undefined) {
        const { rereviewTrigger, relabelPendingAt, ...rest } = current;
        return {
          ...rest,
          superseded: false,
          rereviewPending: pending(rereviewTrigger),
          relabelKept: relabelPendingAt !== null,
        };
      }
      // 記録が別の項目に結び直された(ラベルの付け直しで、新しい項目ができた)ときは、この項目のレビューの記録をたどる。
      const reviewed = db
        .select(columns)
        .from(githubPullRequests)
        .where(
          inArray(
            githubPullRequests.githubNodeId,
            db
              .select({ id: pullRequestReviews.githubNodeId })
              .from(pullRequestReviews)
              .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
              .where(eq(runs.workItemId, workItemId)),
          ),
        )
        .get();
      // 別の項目が結ばれた PR の、再レビューの待ちは、その項目のものである。この項目は、待たない。
      return reviewed === undefined
        ? undefined
        : {
            ...reviewed,
            superseded: true,
            rereviewPending: null,
            relabelKept: false,
          };
    },

    listReviewItems(repository, number) {
      const rows = db
        .select({
          id: githubPullRequests.githubNodeId,
          repositoryId: githubPullRequests.repositoryGithubId,
          workItemId: githubPullRequests.workItemId,
        })
        .from(githubPullRequests)
        .where(
          and(
            eq(githubPullRequests.disposition, ADDED),
            eq(githubPullRequests.number, number),
            eq(
              sql<string>`lower(${githubPullRequests.repositoryFullName})`,
              repository.toLowerCase(),
            ),
          ),
        )
        .all();
      const items = new Map<string, ReviewItemOfPullRequest>();
      for (const row of rows) {
        // 記録が今結んでいる項目。
        if (row.workItemId !== null) {
          items.set(row.workItemId, {
            workItemId: row.workItemId,
            repositoryId: row.repositoryId,
          });
        }
        // 記録が別の項目に結び直される前に、この PR をレビューした項目。レビューした実行の項目である。
        const reviewed = db
          .selectDistinct({ workItemId: runs.workItemId })
          .from(pullRequestReviews)
          .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
          .where(eq(pullRequestReviews.githubNodeId, row.id))
          .all();
        for (const { workItemId } of reviewed) {
          items.set(workItemId, { workItemId, repositoryId: row.repositoryId });
        }
      }
      return [...items.values()];
    },

    recordDeclined(pullRequest, decision) {
      const values = {
        repositoryFullName: pullRequest.repository,
        repositoryGithubId: pullRequest.repositoryId,
        number: pullRequest.number,
        url: pullRequest.url,
        trigger: LABEL_TRIGGER,
        triggeredAt: decision.triggeredAt,
        headShaAtLabel: null,
        disposition: DECLINED,
        declineReason: decision.reason,
        workItemId: null,
        decidedAt: decision.at,
      };
      // 作業項目にした記録は、書き換えない。書き換えるのは、断った記録だけである。
      db.insert(githubPullRequests)
        .values({ githubNodeId: pullRequest.id, ...values })
        .onConflictDoUpdate({
          target: githubPullRequests.githubNodeId,
          set: values,
          setWhere: eq(githubPullRequests.disposition, DECLINED),
        })
        .run();
    },

    listUnstartedItems() {
      // 状態ごとに引き、状態の値をそのまま付ける。決まった2つの値だけを、型のまま持つため。
      const unstarted = (status: UnstartedReviewItem["status"]) =>
        db
          .select({
            pullRequestId: githubPullRequests.githubNodeId,
            repository: githubPullRequests.repositoryFullName,
            number: githubPullRequests.number,
            workItemId: workItems.id,
            position: workItems.position,
          })
          .from(githubPullRequests)
          .innerJoin(workItems, eq(workItems.id, githubPullRequests.workItemId))
          .where(
            and(
              eq(githubPullRequests.disposition, ADDED),
              isNull(workItems.deletedAt),
              eq(workItems.status, status),
              registered(),
              not(
                exists(
                  db
                    .select({ id: runs.id })
                    .from(runs)
                    .where(eq(runs.workItemId, workItems.id)),
                ),
              ),
              not(
                exists(
                  db
                    .select({ id: workItemStatusChanges.id })
                    .from(workItemStatusChanges)
                    .where(
                      and(
                        eq(workItemStatusChanges.workItemId, workItems.id),
                        eq(workItemStatusChanges.reason, PR_CLOSED),
                      ),
                    ),
                ),
              ),
            ),
          )
          .all()
          .map(({ position, ...row }) => ({
            position,
            item: { ...row, status } satisfies UnstartedReviewItem,
          }));
      // 作業項目の並び順に返す。並び順の値は、作業項目ごとに別の値である。
      return [...unstarted("todo"), ...unstarted("on_hold")]
        .sort((a, b) => a.position - b.position)
        .map(({ item }) => item);
    },

    pullRequestCancelReason(workItemId) {
      const last = db
        .select({ reason: workItemStatusChanges.reason })
        .from(workItemStatusChanges)
        .where(
          and(
            eq(workItemStatusChanges.workItemId, workItemId),
            eq(workItemStatusChanges.toStatus, "canceled"),
          ),
        )
        .orderBy(desc(workItemStatusChanges.id))
        .limit(1)
        .get();
      return last?.reason === "pr_closed" || last?.reason === "pr_taken"
        ? last.reason
        : null;
    },

    relabel(pullRequestId, { triggeredAt, headSha, at, replacement }) {
      // 状態を読んでから書くまでの間に、状態が変わらないよう、1つのトランザクションにする。IMMEDIATE で始める理由は、`move` と同じ。
      return db.transaction(
        (tx): RelabelOutcome => {
          const row = tx
            .select({
              workItemId: githubPullRequests.workItemId,
              status: workItems.status,
              deletedAt: workItems.deletedAt,
              rereviewTrigger: githubPullRequests.rereviewTrigger,
            })
            .from(githubPullRequests)
            .leftJoin(
              workItems,
              eq(workItems.id, githubPullRequests.workItemId),
            )
            .where(
              and(
                eq(githubPullRequests.githubNodeId, pullRequestId),
                eq(githubPullRequests.disposition, ADDED),
              ),
            )
            .get();
          if (row === undefined) return "unchanged";
          const { workItemId, status, deletedAt, rereviewTrigger } = row;
          const consent = {
            triggeredAt,
            headShaAtLabel: headSha,
            decidedAt: at,
          };
          // 同意を書き換えると、実行の間に受けた付け直しは、この付け直しが上書きする。
          const renewal = {
            ...consent,
            relabelPendingAt: null,
            relabelHeadSha: null,
          };
          const rewrite = (extra: {
            rereviewTrigger?: ReviewTrigger | null;
          }) => {
            tx.update(githubPullRequests)
              .set({ ...renewal, ...extra })
              .where(eq(githubPullRequests.githubNodeId, pullRequestId))
              .run();
          };
          // 項目が、完了か削除か、完全に消えていれば、新しい項目が要る。
          if (
            workItemId === null ||
            status === null ||
            deletedAt !== null ||
            status === "done"
          ) {
            if (replacement === null) return "needs_replacement";
            insertWorkItem(tx, replacement);
            // 前の項目の再レビューの受け取り待ちと、まだ結んでいない返信は、新しい項目に持ち越さない。
            tx.update(githubPullRequests)
              .set({
                ...renewal,
                workItemId: replacement.id,
                rereviewTrigger: null,
              })
              .where(eq(githubPullRequests.githubNodeId, pullRequestId))
              .run();
            dropUntiedReviewReplies(tx, pullRequestId);
            return "replaced";
          }
          if (RENEWABLE_STATUSES.some((candidate) => candidate === status)) {
            // 指摘を直す修正の後の再レビューを待っていた項目は、付け直しの再レビューを待つことにする。
            // 同意が新しい先頭に動くので、修正の後の再レビューの数え方(`fix`)のままにせず、数え直す。
            rewrite(
              rereviewTrigger === FIX_TRIGGER
                ? { rereviewTrigger: RELABEL_TRIGGER }
                : {},
            );
            return "renewed";
          }
          if (status === "reported") {
            // 状態は、同じトランザクションの中で、確認待ちと読んだ。書き込みの鍵を持っているので、その間に変わらない。
            tx.update(workItems)
              .set({ status: "todo", finishedAt: null })
              .where(eq(workItems.id, workItemId))
              .run();
            recordStatusChange(tx, workItemId, "reported", "todo", {
              at,
              actor: "factory",
              reason: REREVIEW,
              runId: null,
            });
            rewrite({ rereviewTrigger: RELABEL_TRIGGER });
            // 返信を数えて待っていた再レビューは、付け直しの再レビューになる。数えた返信は、後の返信と混ぜない。
            dropUntiedReviewReplies(tx, pullRequestId);
            return "rereview";
          }
          // 進行中と一時停止の項目は、同意を書き換えない。走っている実行は、始めたときの同意で進む。
          // 付け直しは捨てず、実行が終わった後に再レビューを始めるために残す(`startPendingRelabels`)。
          tx.update(githubPullRequests)
            .set({
              triggeredAt,
              decidedAt: at,
              relabelPendingAt: at,
              relabelHeadSha: headSha,
            })
            .where(eq(githubPullRequests.githubNodeId, pullRequestId))
            .run();
          return "touched";
        },
        { behavior: "immediate" },
      );
    },

    adoptKeptRelabel(workItemId, runStartedAt) {
      // 読んでから書くまでの間に、付け直しが変わらないよう、1つのトランザクションにする。
      db.transaction(
        (tx) => {
          const kept = tx
            .select({
              pullRequestId: githubPullRequests.githubNodeId,
              pendingAt: githubPullRequests.relabelPendingAt,
              headSha: githubPullRequests.relabelHeadSha,
            })
            .from(githubPullRequests)
            .where(
              and(
                eq(githubPullRequests.workItemId, workItemId),
                isNotNull(githubPullRequests.relabelPendingAt),
              ),
            )
            .get();
          if (
            kept?.pendingAt != null &&
            kept.pendingAt.getTime() < runStartedAt.getTime()
          ) {
            tx.update(githubPullRequests)
              .set({
                headShaAtLabel: kept.headSha,
                relabelPendingAt: null,
                relabelHeadSha: null,
              })
              .where(eq(githubPullRequests.githubNodeId, kept.pullRequestId))
              .run();
          }
        },
        { behavior: "immediate" },
      );
    },

    startPendingRelabels(at, { postingEnabled }) {
      // 読んでから書くまでの間に状態が変わらないよう、1つのトランザクションにする。IMMEDIATE で始める理由は、`move` と同じ。
      return db.transaction(
        (tx) => {
          const started: { repository: string; number: number }[] = [];
          const pending = tx
            .select({
              pullRequestId: githubPullRequests.githubNodeId,
              repository: githubPullRequests.repositoryFullName,
              number: githubPullRequests.number,
              workItemId: workItems.id,
              headSha: githubPullRequests.relabelHeadSha,
            })
            .from(githubPullRequests)
            .innerJoin(
              workItems,
              eq(workItems.id, githubPullRequests.workItemId),
            )
            .where(
              and(
                eq(githubPullRequests.disposition, ADDED),
                isNull(workItems.deletedAt),
                eq(workItems.status, "reported"),
                isNotNull(githubPullRequests.relabelPendingAt),
                registered(),
              ),
            )
            .orderBy(asc(workItems.position))
            .all();
          for (const item of pending) {
            // 終わったレビューの投稿が片付くまで、待つ。次の実行が始まると、そのレビューが投稿されなくなる。
            if (postingEnabled && !isPostSettled(tx, item.workItemId)) continue;
            tx.update(workItems)
              .set({ status: "todo", finishedAt: null })
              .where(eq(workItems.id, item.workItemId))
              .run();
            recordStatusChange(tx, item.workItemId, "reported", "todo", {
              at,
              actor: "factory",
              reason: REREVIEW,
              runId: null,
            });
            tx.update(githubPullRequests)
              .set({
                headShaAtLabel: item.headSha,
                rereviewTrigger: RELABEL_TRIGGER,
                relabelPendingAt: null,
                relabelHeadSha: null,
              })
              .where(eq(githubPullRequests.githubNodeId, item.pullRequestId))
              .run();
            dropUntiedReviewReplies(tx, item.pullRequestId);
            started.push({ repository: item.repository, number: item.number });
          }
          return started;
        },
        { behavior: "immediate" },
      );
    },

    listReportedItems() {
      // 状態ごとに引き、状態の値をそのまま付ける(`listUnstartedItems` と同じ理由)。
      const reported = (status: ReportedReviewItem["status"]) =>
        db
          .select({
            pullRequestId: githubPullRequests.githubNodeId,
            repository: githubPullRequests.repositoryFullName,
            number: githubPullRequests.number,
            workItemId: workItems.id,
            position: workItems.position,
          })
          .from(githubPullRequests)
          .innerJoin(workItems, eq(workItems.id, githubPullRequests.workItemId))
          .where(
            and(
              eq(githubPullRequests.disposition, ADDED),
              isNull(workItems.deletedAt),
              eq(workItems.status, status),
              registered(),
              // 確認待ちでない項目は、結果が出た実行がすでにあるものだけである。
              status === "reported"
                ? undefined
                : exists(
                    db
                      .select({ id: runs.id })
                      .from(runs)
                      .where(
                        and(
                          eq(runs.workItemId, workItems.id),
                          isNotNull(runs.reviewReport),
                        ),
                      ),
                  ),
            ),
          )
          .all()
          .map(({ position, ...row }) => ({
            position,
            item: { ...row, status } satisfies ReportedReviewItem,
          }));
      return [
        ...reported("reported"),
        ...reported("todo"),
        ...reported("on_hold"),
      ]
        .sort((a, b) => a.position - b.position)
        .map(({ item }) => item);
    },

    addItem({ item, pullRequest, triggeredAt, headSha, at }) {
      // 作業項目と記録は、1つのトランザクションで書く。どちらかだけが残ると、同じ PR から、作業項目がもう1つできるため。
      // IMMEDIATE で始める理由は、sqlite-work-item-repository.ts の `move` と同じ。
      return db.transaction(
        (tx) => {
          const existing = tx
            .select({ disposition: githubPullRequests.disposition })
            .from(githubPullRequests)
            .where(eq(githubPullRequests.githubNodeId, pullRequest.id))
            .get();
          if (existing?.disposition === ADDED) return "already_added";
          insertWorkItem(tx, item);
          const values = {
            repositoryFullName: pullRequest.repository,
            repositoryGithubId: pullRequest.repositoryId,
            number: pullRequest.number,
            url: pullRequest.url,
            trigger: LABEL_TRIGGER,
            triggeredAt,
            headShaAtLabel: headSha,
            disposition: ADDED,
            declineReason: null,
            workItemId: item.id,
            decidedAt: at,
          };
          tx.insert(githubPullRequests)
            .values({ githubNodeId: pullRequest.id, ...values })
            .onConflictDoUpdate({
              target: githubPullRequests.githubNodeId,
              set: values,
            })
            .run();
          return "added";
        },
        { behavior: "immediate" },
      );
    },
  };
}
