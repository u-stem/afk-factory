import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";

import type {
  FindingAnswer,
  PreviousReview,
  PullRequestReviewStore,
  ReviewReply,
} from "@/server/application/ports/pull-request-review-store";
import { isChangeRequestReplyKind } from "@/server/domain/change-request";
import type { ChangeRequestEntryKind } from "@/server/domain/change-request";
import { isReviewDraft } from "@/server/domain/factory-settings";
import type { FixConsentFacts } from "@/server/domain/finding-fix-rereview";
import {
  isReviewMode,
  isReviewTrigger,
  type ReviewMode,
  type ReviewReads,
  type ReviewTrigger,
  unconfinedReads,
} from "@/server/domain/pull-request-review";
import { dropUntiedReviewReplies } from "@/server/infrastructure/db/drop-untied-review-replies";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changesOf,
  filesOf,
} from "@/server/infrastructure/db/review-diff-reads";
import {
  changeRequestEntries,
  changeRequests,
  githubPullRequests,
  pullRequestReviewReplies,
  pullRequestReviews,
  reviewFindingHandoffs,
  reviewHandoffs,
  runs,
} from "@/server/infrastructure/db/schema";
import { parseStoredReviewReport } from "@/server/infrastructure/review-report";

// 値は domain が決める(`ReviewMode`、`ReviewTrigger`)。
const EXECUTING: ReviewMode = "executing";
const READ_ONLY: ReviewMode = "read_only";
const LABEL_TRIGGER: ReviewTrigger = "label";
const RELABEL_TRIGGER: ReviewTrigger = "relabel";
const REPLY_TRIGGER: ReviewTrigger = "reply";
const FIX_TRIGGER: ReviewTrigger = "fix";

// 修正の後の再レビューの判断。値は domain が決める(`FixRereviewOutcome`)。
const FIX_STARTED = "started";

// 返信の記録の扱い。値は domain が決める。
const COUNTED = "counted";

// 前のレビューを探すときに、報告が読み戻せないレビューを飛ばして、さかのぼる数の上限。
const PREVIOUS_LOOKBACK = 10;

// 読んだ場所の確かめの列。
export const REVIEW_READS_COLUMNS = {
  readsStarted: pullRequestReviews.readsStarted,
  readsAudited: pullRequestReviews.readsAudited,
  readsTotal: pullRequestReviews.readsTotal,
  readsMatched: pullRequestReviews.readsMatched,
  readsOutside: pullRequestReviews.readsOutside,
  readsUnconfirmed: pullRequestReviews.readsUnconfirmed,
  readsUnknown: pullRequestReviews.readsUnknown,
};

type ReadsRow = Pick<
  typeof pullRequestReviews.$inferSelect,
  keyof typeof REVIEW_READS_COLUMNS
>;

function readsOf(row: ReadsRow): ReviewReads {
  return {
    started: row.readsStarted,
    audited: row.readsAudited,
    reads: row.readsTotal,
    matched: row.readsMatched,
    outside: row.readsOutside,
    unconfirmed: row.readsUnconfirmed,
    unknown: row.readsUnknown,
  };
}

// PR が許す方式。列を足す前の行は、方式と同じである。
export const ALLOWED_MODE = sql<string>`coalesce(${pullRequestReviews.allowedMode}, ${pullRequestReviews.mode})`;

// 保存したレビューの報告の文を、後の実行の頼みに載せてよいかを答える(`unconfinedReads`)。
// 知らない方式は、読むだけとして扱う。
export function isCarriableReview(
  row: ReadsRow & { readonly mode: string },
): boolean {
  const mode = row.mode === EXECUTING ? EXECUTING : READ_ONLY;
  return unconfinedReads(mode, readsOf(row)) === null;
}

// 同じタスクの、ほかの実行のうち、最も新しいレビューの記録。報告がなければ(失敗か中止で終わった実行)、それを返す。
// 失敗した再レビューを、人が試し直したときに、きっかけと返信を引き継ぐために読む。
function failedRereview(
  db: Pick<AppDatabase, "select">,
  runId: string,
  pullRequestId: string,
): { readonly id: string; readonly trigger: string } | undefined {
  const latest = db
    .select({
      id: pullRequestReviews.id,
      trigger: pullRequestReviews.trigger,
      reviewReport: runs.reviewReport,
    })
    .from(pullRequestReviews)
    .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
    .where(
      and(
        eq(pullRequestReviews.githubNodeId, pullRequestId),
        ne(pullRequestReviews.runId, runId),
        inArray(
          runs.workItemId,
          db
            .select({ workItemId: runs.workItemId })
            .from(runs)
            .where(eq(runs.id, runId)),
        ),
      ),
    )
    .orderBy(desc(pullRequestReviews.createdAt), desc(pullRequestReviews.id))
    .get();
  return latest === undefined || latest.reviewReport !== null
    ? undefined
    : { id: latest.id, trigger: latest.trigger };
}

// ログインしているユーザー以外が書いた返信を、数えて結んだレビューの記録の ID。
export function notFromViewer(
  db: Pick<AppDatabase, "select">,
  pullRequestId: string,
): ReadonlySet<string | null> {
  return new Set(
    db
      .select({ reviewId: pullRequestReviewReplies.reviewId })
      .from(pullRequestReviewReplies)
      .where(
        and(
          eq(pullRequestReviewReplies.pullRequestId, pullRequestId),
          eq(pullRequestReviewReplies.disposition, COUNTED),
          eq(pullRequestReviewReplies.authorIsViewer, false),
          isNotNull(pullRequestReviewReplies.reviewId),
        ),
      )
      .all()
      .map((row) => row.reviewId),
  );
}

/** 連なりを確かめるのに読む、レビュー1つの記録。 */
type ChainedReview = {
  readonly id: string;
  /** PR が許す方式(`ALLOWED_MODE`)。 */
  readonly allowedMode: string;
  readonly trigger: string;
  /** 頼みに結果の文を入れた、前のレビュー。入れていなければ null。 */
  readonly previousReviewId: string | null;
};

// きっかけの連なりの始まりか。ラベルで始めたレビュー(`label`)と、付け直したラベルで始めて、前のレビューの文を渡されなかったレビューである。
// 渡されなければ、PR を最初から確かめているので、前のレビューに混ざった文は、伝わらない。
function startsChain({ trigger, previousReviewId }: ChainedReview): boolean {
  return (
    trigger === LABEL_TRIGGER ||
    (trigger === RELABEL_TRIGGER && previousReviewId === null)
  );
}

// 前のレビューの結果に、ほかの人の文が混ざっていないと言えるかを答える。
// `chain` は、前のレビューから古い方へ、同じ PR のレビューを並べたもの。連なりの始まりは、`startsChain` で決める。
// 連なりのレビューが、1つでも読むだけしか許さない PR のものか、ほかの人の返信を受けていれば、後のレビューの結果にも、その文が混ざりうる。
export function isTrustedChain(
  chain: readonly ChainedReview[],
  others: ReadonlySet<string | null>,
): boolean {
  const start = chain.findIndex(startsChain);
  const links = start === -1 ? chain : chain.slice(0, start + 1);
  return links.every(
    (review) => review.allowedMode === EXECUTING && !others.has(review.id),
  );
}

const AUTO_CI: ChangeRequestEntryKind = "auto_ci";

// 修正の後の再レビューが、コードを動かしてよいかを決める材料を、保存した記録から読む。
// `reviewRunId` は、再レビューの前の、報告を持つレビューの実行。そのレビューの指摘を運んで push した修正の実行を、判断の記録から引く。
// 判断の記録か修正の実行を引けなければ、null(同意を延ばさない)。
function fixConsentOf(
  source: Pick<AppDatabase, "select">,
  reviewRunId: string,
): FixConsentFacts | null {
  const decision = source
    .select({
      outcome: reviewHandoffs.fixRereviewOutcome,
      fixRunId: reviewHandoffs.fixRereviewRunId,
    })
    .from(reviewHandoffs)
    .where(eq(reviewHandoffs.runId, reviewRunId))
    .get();
  if (decision?.outcome !== FIX_STARTED || decision.fixRunId === null) {
    return null;
  }
  const fixRun = source
    .select({
      baseSha: runs.baseSha,
      conflictHeadSha: runs.conflictHeadSha,
      pushedSha: runs.pushedSha,
    })
    .from(runs)
    .where(eq(runs.id, decision.fixRunId))
    .get();
  if (fixRun === undefined) return null;
  const carried = source
    .select({
      reviewRunId: reviewFindingHandoffs.reviewRunId,
      reviewedHeadSha: reviewFindingHandoffs.reviewedHeadSha,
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
    .where(eq(changeRequests.runId, decision.fixRunId))
    .all();
  const ciFix = source
    .select({ id: changeRequestEntries.id })
    .from(changeRequests)
    .innerJoin(
      changeRequestEntries,
      eq(changeRequestEntries.changeRequestId, changeRequests.id),
    )
    .where(
      and(
        eq(changeRequests.runId, decision.fixRunId),
        eq(changeRequestEntries.kind, AUTO_CI),
      ),
    )
    .get();
  return {
    carriedCiFix: ciFix !== undefined,
    findings: carried.map((finding) => {
      const review =
        finding.reviewRunId === null
          ? undefined
          : source
              .select({ mode: ALLOWED_MODE })
              .from(pullRequestReviews)
              .where(eq(pullRequestReviews.runId, finding.reviewRunId))
              .get();
      return {
        reviewMode:
          review !== undefined && isReviewMode(review.mode)
            ? review.mode
            : null,
        reviewedHeadSha: finding.reviewedHeadSha,
      };
    }),
    // マージして始めた修正の実行は、準備のときの PR の先頭を、`conflict_head_sha` に持つ。
    preparedHeadSha: fixRun.conflictHeadSha ?? fixRun.baseSha,
    pushedSha: fixRun.pushedSha,
  };
}

// 修正の実行が、レビューの指摘に返した答えを、指摘の位置ごとに読む。
// `reviewRunId` は、指摘を書いたレビューの実行。その実行の指摘を運んだ中身の、答えを読む。
// 失敗した修正の実行の指摘を持ち越すと、同じ指摘が2つの中身に並ぶ。答えを返した中身のうち、返した時刻が新しいものを取る(同じ時刻なら、中身の ID が大きいもの)。
// 答えの2つの列が片方だけ NULL の行と、知らない種別は、書いた側の誤りなので、飛ばさず、例外にする。
export function fixAnswersOf(
  source: Pick<AppDatabase, "select">,
  reviewRunId: string,
): ReadonlyMap<number, FindingAnswer> {
  const rows = source
    .select({
      id: changeRequestEntries.id,
      findingIndex: reviewFindingHandoffs.findingIndex,
      replyKind: changeRequestEntries.replyKind,
      replyBody: changeRequestEntries.replyBody,
    })
    .from(reviewFindingHandoffs)
    .innerJoin(
      changeRequestEntries,
      eq(changeRequestEntries.id, reviewFindingHandoffs.entryId),
    )
    .where(
      and(
        eq(reviewFindingHandoffs.reviewRunId, reviewRunId),
        or(
          isNotNull(changeRequestEntries.replyKind),
          isNotNull(changeRequestEntries.replyBody),
        ),
      ),
    )
    .orderBy(
      desc(changeRequestEntries.repliedAt),
      desc(changeRequestEntries.id),
    )
    .all();
  const answers = new Map<number, FindingAnswer>();
  for (const row of rows) {
    const { replyKind, replyBody } = row;
    if (replyKind === null || !isChangeRequestReplyKind(replyKind)) {
      throw new Error(
        `Invalid finding entry row ${row.id}: replyKind invalid_value`,
      );
    }
    if (replyBody === null) {
      throw new Error(
        `Invalid finding entry row ${row.id}: replyBody invalid_value`,
      );
    }
    // 新しい順に並べたので、先に入れた答えが、最も新しい。
    if (!answers.has(row.findingIndex)) {
      answers.set(row.findingIndex, { kind: replyKind, body: replyBody });
    }
  }
  return answers;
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
        allowedMode: review.allowedMode,
        trigger: review.trigger,
        draftPolicy: review.draftPolicy,
        executed: false,
        stopReason: null,
        // 準備からやり直した実行は、頼みも作り直す。前の頼みが見せた値は、残さない。
        previousReviewId: null,
        previousShown: null,
        // 準備からやり直した実行は、先頭が進んでいることがある。範囲は、準備が続けて書き直す。
        changes: null,
        diffReadFiles: "[]",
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
            // 失敗した再レビューを試し直す実行は、失敗した記録に結んだ返信も受け取る。
            const failed = failedRereview(
              tx,
              review.runId,
              review.pullRequestId,
            );
            const notTied = isNull(pullRequestReviewReplies.reviewId);
            tx.update(pullRequestReviewReplies)
              .set({ reviewId: written.id })
              .where(
                and(
                  eq(
                    pullRequestReviewReplies.pullRequestId,
                    review.pullRequestId,
                  ),
                  eq(pullRequestReviewReplies.disposition, COUNTED),
                  failed === undefined
                    ? notTied
                    : or(
                        notTied,
                        eq(pullRequestReviewReplies.reviewId, failed.id),
                      ),
                ),
              )
              .run();
          } else {
            // 返信が決めたレビューではない。結んでいない返信は、このレビューの後に読み直される。
            dropUntiedReviewReplies(tx, review.pullRequestId);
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
      // 受け取り待ちの再レビューがなく、記録もない実行は、失敗した再レビューを試し直すかもしれない。
      const failed =
        own === undefined && (waiting ?? null) === null
          ? failedRereview(db, runId, pullRequestId)
          : undefined;
      const trigger = (() => {
        const value =
          own === undefined
            ? (waiting ?? failed?.trigger ?? LABEL_TRIGGER)
            : own.trigger;
        if (!isReviewTrigger(value)) return invalid(runId, "trigger");
        return value;
      })();
      // 返信は、実行の記録に結んだものか、まだ結んでいない(記録がない実行が受け取る)ものである。
      // 失敗した再レビューを試し直す実行は、失敗した記録に結んだ返信も受け取る。
      const notTied = and(
        eq(pullRequestReviewReplies.pullRequestId, pullRequestId),
        isNull(pullRequestReviewReplies.reviewId),
      );
      const replyRows = db
        .select()
        .from(pullRequestReviewReplies)
        .where(
          and(
            eq(pullRequestReviewReplies.disposition, COUNTED),
            own === undefined
              ? failed === undefined
                ? notTied
                : or(notTied, eq(pullRequestReviewReplies.reviewId, failed.id))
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
      // この実行より前の、この PR のレビューを、新しい順に。
      const earlier = db
        .select({
          id: pullRequestReviews.id,
          runId: pullRequestReviews.runId,
          mode: pullRequestReviews.mode,
          allowedMode: ALLOWED_MODE,
          trigger: pullRequestReviews.trigger,
          previousReviewId: pullRequestReviews.previousReviewId,
          headSha: pullRequestReviews.headSha,
          changes: pullRequestReviews.changes,
          executed: pullRequestReviews.executed,
          stopReason: pullRequestReviews.stopReason,
          reviewReport: runs.reviewReport,
          ...REVIEW_READS_COLUMNS,
        })
        .from(pullRequestReviews)
        .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
        .where(
          and(
            eq(pullRequestReviews.githubNodeId, pullRequestId),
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
        .all();
      // 報告を読み戻せる、最も新しいレビューを、前のレビューにする。
      // 作業のフォルダの中だけを読んだと言えないレビューは、飛ばす。その報告の文を、この実行に渡さないためである。
      let previous: PreviousReview | null = null;
      const withReport = earlier
        .filter((row) => row.reviewReport !== null && isCarriableReview(row))
        .slice(0, PREVIOUS_LOOKBACK);
      for (const candidate of withReport) {
        const stored = parseStoredReviewReport(candidate.reviewReport);
        if (stored.kind === "report") {
          previous = {
            reviewId: candidate.id,
            headSha: candidate.headSha,
            changes: changesOf(candidate.changes),
            report: stored.report,
            // 修正の後の再レビューだけが、前のレビューの指摘への、修正の実行の答えを読む。
            answers:
              trigger === FIX_TRIGGER
                ? fixAnswersOf(db, candidate.runId)
                : new Map(),
            trusted: isTrustedChain(
              earlier.slice(earlier.indexOf(candidate)),
              notFromViewer(db, pullRequestId),
            ),
            ranCode: candidate.executed && candidate.stopReason === null,
          };
          break;
        }
      }
      // 修正の後の再レビューは、前のレビューの指摘を運んだ修正の実行から、同意を延ばす先頭を決める材料を読む。
      const before = earlier.find((row) => row.reviewReport !== null);
      const fix =
        trigger === FIX_TRIGGER && before !== undefined
          ? fixConsentOf(db, before.runId)
          : null;
      return { trigger, replies, previous, fix };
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
      const allowedMode = row.allowedMode ?? row.mode;
      if (!isReviewMode(allowedMode)) return invalid(row.id, "allowed_mode");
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
        allowedMode,
        trigger: row.trigger,
        draftPolicy: row.draftPolicy,
        createdAt: row.createdAt,
        reads: readsOf(row),
        changes: changesOf(row.changes),
        diffRead: filesOf(row.diffReadFiles),
        executed: row.executed,
        stopReason: row.stopReason,
        // 両方の値が揃ったときだけ、見せたとみなす。
        previous:
          row.previousReviewId !== null && row.previousShown !== null
            ? { reviewId: row.previousReviewId, shown: row.previousShown }
            : null,
      };
    },

    recordPrevious(runId, previous) {
      db.update(pullRequestReviews)
        .set({
          previousReviewId: previous?.reviewId ?? null,
          previousShown: previous?.shown ?? null,
        })
        .where(eq(pullRequestReviews.runId, runId))
        .run();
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

    changeMode(runId, mode) {
      db.update(pullRequestReviews)
        .set({ mode })
        .where(eq(pullRequestReviews.runId, runId))
        .run();
    },

    recordChanges(runId, changes) {
      db.update(pullRequestReviews)
        .set({ changes: changes === null ? null : JSON.stringify(changes) })
        .where(eq(pullRequestReviews.runId, runId))
        .run();
    },

    markDiffRead(runId, files) {
      // 読み直しと書き込みを、1つのトランザクションにする。同じ実行の道具の呼び出しが重なっても、足した分を失わないため。
      db.transaction(
        (tx) => {
          const row = tx
            .select({
              changes: pullRequestReviews.changes,
              diffReadFiles: pullRequestReviews.diffReadFiles,
            })
            .from(pullRequestReviews)
            .where(eq(pullRequestReviews.runId, runId))
            .get();
          const changes = row === undefined ? null : changesOf(row.changes);
          if (row === undefined || changes === null) return;
          const changed = new Set(changes.files);
          const read = filesOf(row.diffReadFiles);
          const added = files.filter(
            (file, index) =>
              changed.has(file) &&
              !read.includes(file) &&
              files.indexOf(file) === index,
          );
          if (added.length === 0) return;
          tx.update(pullRequestReviews)
            .set({ diffReadFiles: JSON.stringify([...read, ...added]) })
            .where(eq(pullRequestReviews.runId, runId))
            .run();
        },
        { behavior: "immediate" },
      );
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
