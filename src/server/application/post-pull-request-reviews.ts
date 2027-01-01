import type { CleanReviewCompletion } from "@/server/application/complete-clean-review";
import { createFailureNotes } from "@/server/application/failure-notes";
import {
  awaitWriteSlot,
  createBackoff,
  createRetryLater,
  type Next,
} from "@/server/application/github-write-round";
import type { HideSupersededReviews } from "@/server/application/hide-superseded-reviews";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  GithubReviewPullRequests,
  PullRequestSnapshot,
} from "@/server/application/ports/github-review-pull-requests";
import type {
  CreatedReview,
  GithubReviews,
  ReviewDiff,
  ReviewLineComment,
  ViewerReviews,
  WriteFailure,
  WriteResult,
} from "@/server/application/ports/github-reviews";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { PostTextPreparer } from "@/server/application/ports/post-text-preparer";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  PostableReview,
  ReviewPostStore,
} from "@/server/application/ports/review-post-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { ResolveSettledReviewThreads } from "@/server/application/resolve-settled-review-threads";
import { judgeReviewLabel } from "@/server/application/review-label";
import {
  createReviewTextGate,
  type RenderedReviewText,
} from "@/server/application/review-text-gate";
import type { FindUnhandedFindings } from "@/server/application/unhanded-findings";
import type { FactorySettings } from "@/server/domain/factory-settings";
import type { LocalNames } from "@/server/domain/local-names";
import { POST_WINDOW_MS, STALE_POSTING_MS } from "@/server/domain/post-attempt";
import {
  hasNoFindingsAndNoUnverified,
  reviewCompletion,
  unconfinedReads,
} from "@/server/domain/pull-request-review";
import {
  composeFindingComment,
  composeReviewBody,
  hasReviewMarker,
  type InlineFinding,
  isFactoryReviewBody,
  isReviewPostDue,
  judgePostMode,
  judgeRequestedPost,
  openPreviousCount,
  pendingStatusDescription,
  placeFindings,
  REVIEW_DRAFT_WATCH_MS,
  REVIEW_STATUS_CONTEXT,
  type ReviewPostReason,
  reviewPostWindowStart,
  statusDescription,
  strictestDraft,
  trustedReviewUrl,
  type UnhandedFindings,
} from "@/server/domain/review-post";

export type PostPullRequestReviews = () => Promise<void>;

// 本文に書く、前の指摘の結果。途中で止めたレビューの結果は、確かめ終えたものと読まれるので、書かない。
function previousOf(
  review: PostableReview,
): Parameters<typeof composeReviewBody>[0]["previous"] {
  const { report, previousFindings } = review;
  return report.previous === null ||
    report.outcome === "stopped" ||
    previousFindings === null ||
    previousFindings === 0
    ? null
    : {
        total: previousFindings,
        verdicts: report.previous.verdicts.map(({ verdict }) => verdict),
      };
}

// 書いたレビューが、同じ PR の同じ版の、前の成功のステータスを止めるか。
// 指摘があるか、指摘が平文に混ざったか(形にならなかった)、長さで落ちたかもしれないレビューが、止める。
function stopsEarlierSuccess(report: PostableReview["report"]): boolean {
  return report.findings.length > 0 || report.unstructured || report.truncated;
}

// 書いた下書きを、あなたが送ったか捨てたかを読み戻す間隔(ミリ秒)。1つの下書きにつき、これより短い間隔では読まない。
const DRAFT_CHECK_INTERVAL_MS = 15 * 60 * 1000;

// 1回の回の値。GitHub に書いた数と、読んだログイン名(回の間だけ覚える)。
// `onlyRequested` は、「レビューの投稿」が切れていて、人が頼んだレビューの投稿だけを片付ける回か。
type Round = {
  writes: number;
  login: string | undefined;
  readonly onlyRequested: boolean;
};

/** 読んだ場所を確かめられなかった判定ごとの、止める理由。 */
const READS_HELD_REASONS = {
  outside: "reads_outside",
  unknown_form: "reads_unknown_form",
  unconfirmed: "reads_unconfirmed",
} as const;

// 1つの手順の答え。ここで終えるなら、回の続け方を持つ。
type Step<T> =
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "next"; readonly next: Next };

/** 投稿するレビューと、書く先。 */
type PostTarget = {
  readonly review: PostableReview;
  readonly postId: string;
  /** タスクに効いているプロダクト。タスクかプロダクトがなければ null。 */
  readonly productId: string | null;
  /** ログに書く、PR の表記(`owner/name#番号`)。 */
  readonly where: string;
};

/** 指摘を置く先。 */
type Place = {
  readonly snapshot: PullRequestSnapshot;
  /** PR の先頭が、レビューした版から動いたか。 */
  readonly moved: boolean;
  /** 動いていなければ PR の今の差分、動いていればレビューした版の差分。指摘がなければ、読まずに空にする。 */
  readonly diff: ReviewDiff;
};

/** 書く直前に読み直した、設定と PR。 */
type Confirmed = {
  readonly settings: FactorySettings;
  readonly snapshot: PullRequestSnapshot;
};

/** 書く内容。 */
type Composed = {
  readonly draft: boolean;
  readonly moved: boolean;
  /** 行のコメントの控え。`comments` と同じ順に並ぶ。 */
  readonly inline: readonly InlineFinding[];
  readonly comments: readonly ReviewLineComment[];
  readonly body: string;
  /** 行のコメントかコミットを断られたときに書き直す、すべての指摘を持つ本文。 */
  readonly bodyOnly: string;
  readonly statusEligible: boolean;
};

/** 書いた答えと、本文だけで書き直した理由。書き直していなければ null。 */
type Written = {
  readonly answer: WriteResult<CreatedReview>;
  readonly fallback: "body_only" | "commit_rejected" | null;
};

// 投稿する期間を過ぎたか。レビューが終わった時刻から数える。人が頼んだレビューは、終わった時刻と頼んだ時刻の、遅い方から数える。
function isExpired(review: PostableReview, now: Date): boolean {
  const start = reviewPostWindowStart(review.finishedAt, review.requestedAt);
  return now.getTime() - start.getTime() > POST_WINDOW_MS;
}

// 記録だけで決まる、投稿しない結果。当てはまらず、GitHub を読む手順に進むなら undefined。
function settlementFromRecord(
  review: PostableReview,
  enabledAt: Date,
  expired: boolean,
):
  | {
      readonly state: "held" | "skipped";
      readonly reason: ReviewPostReason;
    }
  | undefined {
  // 実行を始めた時刻で比べる。実行の間に投稿を入れても、その実行の結果は書かない。
  // 人が頼んだレビューは、頼んだこと自体が同意なので、さかのぼって書く。
  if (
    review.requestedAt === null &&
    review.startedAt.getTime() < enabledAt.getTime()
  ) {
    return { state: "skipped", reason: "before_enabled" };
  }
  if (expired) {
    const waited = review.post?.state === "waiting_pending_review";
    return {
      state: "skipped",
      reason: waited ? "waiting_expired" : "window_expired",
    };
  }
  // 下書きでも書かない。1回も読んでいない実行も、確かめの欠落を疑って、書かない。
  const unconfined = unconfinedReads(review.mode, review.reads);
  return unconfined === null
    ? undefined
    : { state: "held", reason: READS_HELD_REASONS[unconfined] };
}

// 行のコメントと、その控え。控えは、書いた後に読み戻したコメントを、指摘に結ぶのに使う。
function lineCommentsOf(
  rendered: RenderedReviewText,
  places: readonly InlineFinding[],
  postId: string,
): Pick<Composed, "inline" | "comments"> {
  const placeAt = new Map(places.map((place) => [place.index, place]));
  const inline: InlineFinding[] = [];
  const comments = rendered.findings.flatMap(
    (finding, index): ReviewLineComment[] => {
      const place = placeAt.get(index);
      if (place === undefined) return [];
      inline.push(place);
      return [
        {
          path: place.path,
          line: place.line,
          body: composeFindingComment({
            label: finding.label,
            depth: finding.depth,
            title: finding.title,
            body: finding.body,
            checked: finding.checked,
            postId,
            index,
          }),
        },
      ];
    },
  );
  return { inline, comments };
}

// 断られたレビューを、本文だけで書き直す理由。書き直さなければ null。
// コミットを断られたときは、PR の先頭が動いたと、読んで確かめたときだけ書き直す。
function fallbackOf(
  outcome: WriteFailure,
  { comments, moved }: Composed,
): Written["fallback"] {
  if (outcome === "unresolvable" && comments.length > 0) return "body_only";
  return outcome === "commit_rejected" && moved ? "commit_rejected" : null;
}

/**
 * ファクトリーのレビューの結果を、GitHub に1つのレビューとして書くユースケースを作る。
 *
 * 手順と、待つ、止める、試し直すの決まりは、`docs/factory/pipeline.md` の「レビューの投稿」にある。変えたら、そこも直す。
 * どの手順でも、次を守る。
 * - 承認も、変更の依頼もしない。送るときは `COMMENT` で書く。
 * - 書く先(リポジトリ、PR、コミット)は、保存した記録だけで決める。エージェントの文からは決めない。
 * - レビューを作る書き込みは、結果が分からなければ、書かれていないと確かめるまで、書き直さない。
 * - ログには、固定の文と、ID と区分だけを書く。レビューの本文と、見つかった値は書かない。
 *
 * @param deps 設定、投稿の記録、PR とレビューの ports、秘密の値の走査、タスクとプロダクト、この Mac の名前、時刻と待ちと ID の ports。
 *   `log` は、英語の1行を渡す。
 * @returns 1回分の投稿を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createPostPullRequestReviews(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: ReviewPostStore;
  readonly pullRequests: Pick<GithubReviewPullRequests, "readPullRequest">;
  readonly reviews: GithubReviews;
  readonly leaks: Pick<LeakScanner, "scanText">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly products: Pick<ProductRepository, "listIntakeProducts">;
  /** 本文に出してはいけない、この Mac のパスとユーザー名。 */
  readonly local: LocalNames;
  /** エージェントの Markdown を、GitHub に書く文にする。 */
  readonly markdown: PostTextPreparer;
  /** レビューが GitHub に届いた(下書きでなく、送った)ときに、指摘のないレビューのタスクを完了にする。投げない。 */
  readonly cleanReviews: Pick<CleanReviewCompletion, "complete">;
  /** 元のタスクの修正に渡さずに残る指摘を答える。本文に、件数と理由を書くため。 */
  readonly unhandedFindings: FindUnhandedFindings;
  /** 再レビューが片づいたと判断した、前の指摘のスレッドを解決する。回の初めの後始末で流す。投げない。 */
  readonly resolveThreads: ResolveSettledReviewThreads;
  /** 新しいレビューに置き換わった、前のレビューの本文を隠す。回の初めの後始末の最後に流す。 */
  readonly hideSuperseded: HideSupersededReviews;
  readonly clock: Clock;
  /** 続けて書く2つの間の待ち。ミリ秒を渡す。テストは、眠らずに長さだけを控える。 */
  readonly pause: (ms: number) => Promise<void>;
  readonly idGenerator: IdGenerator;
  readonly log: (message: string) => void;
  /** 投げられた失敗のたびに、投げられた値を渡す先。同じ失敗のログを抑えた回でも渡す(`createFailureNotes`)。 */
  readonly onFailure: (error: unknown) => void;
}): PostPullRequestReviews {
  // 問い合わせの回数の上限に当たったときに、問い合わせを控える間。
  const backoff = createBackoff(deps.clock);
  // 読めなかったレビューを、間を空けて試し直す。
  const retries = createRetryLater<string>(deps.clock);
  // 待っていることをログに書いたレビュー。書けたら、忘れる。同じ文を、毎回の回で書かないため。
  const loggedWaits = new Set<string>();
  // 下書きを、次に読み戻してよい時刻(ミリ秒)。メモリだけに持つ。
  const draftChecks = new Map<string, number>();
  // 段が投げたことの記録。
  const failures = createFailureNotes(deps.log, deps.onFailure);

  function id(): string {
    return deps.idGenerator.generate();
  }

  // 読めなかった理由から、続け方を決める。回数の上限なら、回を終える。
  function nextAfterReadFailure(failure: string): Next {
    return failure === "gh_rate_limited" ? "backoff" : "later";
  }

  // 本文の関所。指摘を元のタスクに渡す段と、同じものを使う(`createReviewTextGate`)。
  // 秘密の値の走査を通した文は、レビューの ID と PR の先頭で覚え、次の回に走査し直さない。
  const textGate = createReviewTextGate({
    markdown: deps.markdown,
    local: deps.local,
    leaks: deps.leaks,
  });

  // 呼ばずに決めた結果を書き、ログに残す。呼ぶのは、書き換えてよい記録(なし、待ち、確かに書かれていない失敗)のレビューだけである。
  function settle(
    review: PostableReview,
    postId: string,
    state: "held" | "skipped",
    reason: ReviewPostReason,
  ): void {
    deps.store.settle(
      { reviewId: review.reviewId, postId },
      { state, reason },
      deps.clock.now(),
    );
    deps.log(
      `Did not post the review of ${review.repository}#${review.number}: ${state} (${reason})`,
    );
  }

  // 行のコメントの ID を読み戻して、記録に書く。読めなければ、次の回に読み直す。
  // `unobserved` は、書いた結果を、ファクトリーが見ていない(印で見つけた)投稿のときに真にする。控えの書き直しを、そのときだけ許すため。
  // 読み戻しを、次の回に読み直すときは、その事実を持たないので、偽になる。
  async function readBackComments(
    postId: string,
    repository: string,
    number: number,
    reviewId: number,
    unobserved = false,
  ): Promise<Next> {
    const answer = await deps.reviews.readReviewComments(
      repository,
      number,
      reviewId,
    );
    if (!answer.ok) {
      deps.log(
        `Could not read back the comments of the review of ${repository}#${number} (${answer.failure}); it is tried again in a later round`,
      );
      return nextAfterReadFailure(answer.failure) === "backoff"
        ? "backoff"
        : "go";
    }
    if (answer.value === null) {
      // 消えたレビューは、何度読んでも読めない。読み戻しを終えたと記録する。読めなかったので、行のコメントがないとは言えず、控えは書き直さない。
      deps.log(
        `Could not read back the comments of the review of ${repository}#${number}: the review is not readable; recorded as read`,
      );
      deps.store.recordComments(postId, null);
      return "go";
    }
    deps.store.recordComments(postId, answer.value, unobserved);
    return "go";
  }

  // あなたのレビューを読む。ログイン名は、1回の回に1回だけ読む。
  async function viewerReviews(
    round: Round,
    pullRequestId: string,
  ): Promise<GithubAnswer<ViewerReviews | null>> {
    if (round.login === undefined) {
      const login = await deps.reviews.readViewerLogin();
      if (!login.ok) return login;
      round.login = login.value;
    }
    return deps.reviews.readViewerReviews(pullRequestId, round.login);
  }

  // 結果が分からない投稿を、あなたのレビューを読んで、確かめる。
  // 確かめられなかったときは `unresolved` を返す。読めなかったときは、続け方を返す。
  async function reconcile(
    review: PostableReview,
    postId: string,
    round: Round,
  ): Promise<Next | "unresolved"> {
    const where = `${review.repository}#${review.number}`;
    const answer = await viewerReviews(round, review.pullRequestId);
    if (!answer.ok) {
      deps.log(
        `Could not check whether the review of ${where} was written (${answer.failure})`,
      );
      return nextAfterReadFailure(answer.failure);
    }
    if (answer.value === null) return "unresolved";
    const found = answer.value.reviews.find((candidate) =>
      hasReviewMarker(candidate.body, postId),
    );
    if (found !== undefined) {
      deps.store.complete(
        postId,
        {
          draft: found.state === "PENDING",
          reason: null,
          reviewId: found.databaseId,
          nodeId: found.nodeId,
          url: trustedReviewUrl(found.url, review.repository),
          supersedesStatus: stopsEarlierSuccess(review.report),
        },
        deps.clock.now(),
      );
      deps.log(`Found the review of ${where} that was written: it is posted`);
      if (found.state !== "PENDING")
        deps.cleanReviews.complete(review.workItemId);
      const readBack = await readBackComments(
        postId,
        review.repository,
        review.number,
        found.databaseId,
        true,
      );
      if (readBack === "backoff") return "backoff";
      // 書けたと分かっていた投稿と同じく、前の成功を、次の回まで残さない。
      return settleStatuses(round);
    }
    // 読み切れなかったときは、印がないことを、書かれていない証拠にできない。
    if (!answer.value.complete) return "unresolved";
    deps.store.confirmAbsent(postId, deps.clock.now());
    deps.log(
      `Confirmed that the review of ${where} was not written: it is tried again after a delay`,
    );
    return "go";
  }

  // PR を読み直して、書いてよいかを確かめる。書いてはいけなければ、投稿しない理由を返す。
  async function check(
    review: PostableReview,
    productId: string | null,
  ): Promise<
    | { readonly kind: "ok"; readonly snapshot: PullRequestSnapshot }
    | { readonly kind: "skip"; readonly reason: ReviewPostReason }
    | { readonly kind: "next"; readonly next: Next }
  > {
    const answer = await deps.pullRequests.readPullRequest(
      review.pullRequestId,
    );
    if (!answer.ok) {
      deps.log(
        `Skipped the review of ${review.repository}#${review.number} for now: could not read the pull request (${answer.failure})`,
      );
      return { kind: "next", next: nextAfterReadFailure(answer.failure) };
    }
    const snapshot = answer.value;
    if (snapshot === null) {
      return { kind: "skip", reason: "pull_request_unreadable" };
    }
    if (snapshot.state === "merged") {
      return { kind: "skip", reason: "pull_request_merged" };
    }
    if (snapshot.state === "closed") {
      return { kind: "skip", reason: "pull_request_closed" };
    }
    if (snapshot.repositoryId !== review.repositoryId) {
      return { kind: "skip", reason: "repository_unregistered" };
    }
    // 書く先は、名前で指す。名前が、記録した名前と違えば、別のリポジトリへ書くことになるので、書かない。
    if (
      snapshot.repositoryName.toLowerCase() !== review.repository.toLowerCase()
    ) {
      return { kind: "skip", reason: "repository_renamed" };
    }
    const verdict = judgeReviewLabel(deps, {
      productId,
      snapshot,
      number: review.number,
      url: `https://github.com/${review.repository}/pull/${review.number}`,
    });
    if (verdict.kind === "product_missing") {
      return { kind: "skip", reason: "repository_unregistered" };
    }
    if (verdict.kind === "untrusted") {
      return {
        kind: "skip",
        reason:
          verdict.reason === "label_missing"
            ? "label_missing"
            : "label_not_yours",
      };
    }
    return { kind: "ok", snapshot };
  }

  // レビューの本文を作る。`textFindings` は、本文に書く指摘の、報告の中の位置。
  function bodyOf(
    review: PostableReview,
    rendered: RenderedReviewText,
    spec: {
      readonly textFindings: ReadonlySet<number>;
      readonly inlineCount: number;
      readonly moved: boolean;
      readonly unhanded: UnhandedFindings | null;
      readonly postId: string;
    },
  ): string {
    return composeReviewBody({
      headSha: review.headSha,
      executed: review.report.executed,
      ranPrCode: review.report.ranPrCode,
      readOnly: review.report.mode === "read_only",
      readOnlyReason: review.report.readOnlyReason ?? null,
      moved: spec.moved,
      unhanded: spec.unhanded,
      postId: spec.postId,
      stopReason: rendered.stopReason,
      summary: rendered.summary,
      unverified: rendered.unverified,
      unreadFiles: review.unreadFiles ?? [],
      previous: previousOf(review),
      checked: rendered.checked,
      ciFailed: review.report.ciFailed,
      completion: reviewCompletion(review.report),
      labels: review.report.findings.map((finding) => finding.label),
      findings: rendered.findings.filter((_, index) =>
        spec.textFindings.has(index),
      ),
      inlineCount: spec.inlineCount,
    });
  }

  // ステータスを付ける予定の投稿に、ステータスを付ける。付けた書き込みは、1回の回の上限に数える。
  // 付ける前にサーバーが止まった投稿と、保留に書き換える投稿も、ここで拾う。
  async function settleStatuses(round: Round): Promise<Next> {
    const nowMs = deps.clock.now().getTime();
    for (const due of deps.store.listStatusDue()) {
      // 「レビューの投稿」が切れている回は、人が頼んだ投稿のものだけを付ける。
      if (round.onlyRequested && !due.requested) continue;
      // 成功を付ける直前に、あとから終わった、指摘のある報告がないかを確かめる。あれば、付けない。
      if (due.kind === "success" && deps.store.hasNewerFindings(due.postId)) {
        deps.store.recordStatus(due.postId, null);
        continue;
      }
      // 予定になってから、投稿する期間を過ぎたら、もう試さない。
      if (nowMs - due.sinceMs > POST_WINDOW_MS) {
        deps.store.recordStatus(
          due.postId,
          due.kind === "success" ? "failed" : "pending_failed",
        );
        continue;
      }
      const full = await awaitWriteSlot(round, deps.pause);
      if (full !== undefined) return full;
      round.writes += 1;
      const status = await deps.reviews.setStatus({
        repository: due.repository,
        sha: due.sha,
        context: REVIEW_STATUS_CONTEXT,
        state: due.kind,
        description:
          due.kind === "success"
            ? statusDescription(due.sha)
            : pendingStatusDescription(due.sha),
      });
      if (status.ok) {
        deps.store.recordStatus(due.postId, due.kind);
        continue;
      }
      deps.log(
        `Could not set the status of the review of ${due.repository} (${status.outcome})`,
      );
      if (status.outcome === "rate_limited") return "backoff";
      // 成功を付けられなかったときは、失敗と記録する。保留に書き換えられなかったときは、次の回に試す。確かに断られたとき(と、期間を過ぎたとき)だけ、諦める。
      if (due.kind === "success") {
        deps.store.recordStatus(due.postId, "failed");
      } else if (status.outcome === "rejected") {
        deps.store.recordStatus(due.postId, "pending_failed");
      }
    }
    return "go";
  }

  // 下書き1つが、送られたか捨てられたかを、読み戻す。
  async function readBackDraft(
    draft: ReturnType<ReviewPostStore["listDrafts"]>[number],
    now: Date,
    round: Round,
  ): Promise<Next> {
    const where = `${draft.repository}#${draft.number}`;
    const answer = await viewerReviews(round, draft.pullRequestId);
    if (!answer.ok) {
      deps.log(
        `Could not read the draft review of ${where} (${answer.failure})`,
      );
      return nextAfterReadFailure(answer.failure) === "backoff"
        ? "backoff"
        : "go";
    }
    if (answer.value === null) return "go";
    const found = answer.value.reviews.find(
      (candidate) => candidate.nodeId === draft.githubNodeId,
    );
    if (found !== undefined) {
      if (found.state !== "PENDING") {
        deps.store.markDraftSubmitted(draft.postId, now);
        draftChecks.delete(draft.postId);
        deps.log(`The draft review of ${where} was sent by the user`);
        deps.cleanReviews.complete(draft.workItemId);
      }
    } else if (answer.value.complete) {
      // 全部を読めて、下書きがなければ、捨てられている。
      deps.store.markDraftDiscarded(draft.postId, now);
      draftChecks.delete(draft.postId);
      deps.log(`The draft review of ${where} was discarded by the user`);
    }
    return "go";
  }

  // 下書きとして書いたレビューを、あなたが送ったか、捨てたかを、読み戻す。
  async function watchDrafts(now: Date, round: Round): Promise<Next> {
    const sinceMs = now.getTime() - REVIEW_DRAFT_WATCH_MS;
    const drafts = deps.store.listDrafts(sinceMs);
    // 見張らなくなった下書きの、失敗の記録は忘れる。
    failures.keepOnly(
      "draft|",
      new Set(drafts.map((draft) => `draft|${draft.postId}`)),
    );
    for (const draft of drafts) {
      if (round.onlyRequested && !draft.requested) continue;
      const due = draftChecks.get(draft.postId);
      if (due !== undefined && now.getTime() < due) continue;
      draftChecks.set(draft.postId, now.getTime() + DRAFT_CHECK_INTERVAL_MS);
      // 1つの下書きの例外で、ほかの下書きの読み戻しを止めない。
      const next = await failures.guard<Next>(
        `draft|${draft.postId}`,
        `Failed to read back the draft review of ${draft.repository}#${draft.number}; going on`,
        () => readBackDraft(draft, now, round),
        "go",
      );
      if (next === "backoff") return "backoff";
    }
    return "go";
  }

  // PR の今の差分を読む。読めなければ、間を空けて、次の回に読み直す。
  async function readCurrentDiff(
    review: PostableReview,
  ): Promise<Step<ReviewDiff>> {
    const where = `${review.repository}#${review.number}`;
    const read = await deps.reviews.readDiff(review.repository, review.number);
    if (!read.ok) {
      deps.log(
        `Skipped the review of ${where} for now: could not read the diff (${read.failure})`,
      );
      return { kind: "next", next: nextAfterReadFailure(read.failure) };
    }
    if (read.value === null) {
      deps.log(
        `Skipped the review of ${where} for now: the diff is not readable`,
      );
      return { kind: "next", next: "later" };
    }
    return { kind: "ok", value: read.value };
  }

  // レビューした版の差分を、取り込み先のブランチと比べて読む。PR の先頭が動いた後に使う。
  // 動いた後の行のコメントは、返信できるスレッドを足すだけで、なくても投稿はできる。投稿を、行のコメントのために止めない。
  // そのため、比べられないとき(取り込み先の名前がない、GitHub が断った、読めなかった)は、空の差分で答える。指摘は、すべて本文に書く。
  // 例外は、gh 全体が今は使えないとき(回数の上限、gh の不在、ログインとトークンの不足)で、間を空けて、次の回に読み直す。
  // ネットワークが落ちているときは、書く直前の PR の読み直し(`check`)が止めるので、盲目に書くことはない。
  async function readReviewedDiff(
    review: PostableReview,
    baseRefName: string | null,
  ): Promise<Step<ReviewDiff>> {
    const where = `${review.repository}#${review.number}`;
    const none: Step<ReviewDiff> = { kind: "ok", value: new Map() };
    if (baseRefName === null) return none;
    const read = await deps.reviews.readDiffAt(
      review.repository,
      baseRefName,
      review.headSha,
    );
    if (!read.ok) {
      switch (read.failure) {
        case "gh_rate_limited":
        case "gh_missing":
        case "gh_unauthenticated":
        case "gh_token_rejected":
          deps.log(
            `Skipped the review of ${where} for now: could not read the diff of the reviewed commit (${read.failure})`,
          );
          return { kind: "next", next: nextAfterReadFailure(read.failure) };
        case "gh_timeout":
        case "gh_network":
        case "gh_unexpected":
          deps.log(
            `Writing every finding of the review of ${where} in the body: could not read the diff of the reviewed commit (${read.failure})`,
          );
          return none;
      }
    }
    if (read.value === null) {
      deps.log(
        `Writing every finding of the review of ${where} in the body: GitHub refused to compare the reviewed commit`,
      );
      return none;
    }
    return { kind: "ok", value: read.value };
  }

  // PR を読み直し、書いてはいけなければ、投稿しない結果を書く。
  async function readWritable(
    target: PostTarget,
  ): Promise<Step<PullRequestSnapshot>> {
    const checked = await check(target.review, target.productId);
    if (checked.kind === "next") return checked;
    if (checked.kind === "skip") {
      settle(target.review, target.postId, "skipped", checked.reason);
      return { kind: "next", next: "go" };
    }
    return { kind: "ok", value: checked.snapshot };
  }

  // 結果が分からない投稿が、書かれたかを確かめる。書き直しは、しない。
  async function settleUnknown(
    review: PostableReview,
    postId: string,
    round: Round,
    expired: boolean,
  ): Promise<Next> {
    const outcome = await reconcile(review, postId, round);
    if (outcome !== "unresolved") return outcome;
    if (expired) {
      deps.store.expireUnknown(postId, deps.clock.now());
      deps.log(
        `Gave up checking whether the review of ${review.repository}#${review.number} was written: the period has passed`,
      );
    }
    return "go";
  }

  // あなたの未送信のレビューが PR にあれば、GitHub は、レビューを書かせない。呼ばずに待つ。
  // 待つだけの回を軽くするため、差分も秘密の値の走査も読む前に確かめる。待たずに進んでよければ undefined。
  async function holdForOwnPending(
    target: PostTarget,
    round: Round,
  ): Promise<Next | undefined> {
    const { review, postId, where } = target;
    const own = await viewerReviews(round, review.pullRequestId);
    if (!own.ok) {
      deps.log(
        `Skipped the review of ${where} for now: could not read the reviews (${own.failure})`,
      );
      return nextAfterReadFailure(own.failure);
    }
    const pending = (own.value?.reviews ?? []).filter(
      (candidate) => candidate.state === "PENDING",
    );
    if (pending.length === 0) return undefined;
    // 待つ間も、PR が閉じられたかなどは、確かめる。
    const waiting = await readWritable(target);
    if (waiting.kind === "next") return waiting.next;
    const byFactory = pending.some((candidate) =>
      isFactoryReviewBody(candidate.body),
    );
    deps.store.settle(
      { reviewId: review.reviewId, postId },
      {
        state: "waiting_pending_review",
        reason: byFactory ? "factory_draft" : null,
      },
      deps.clock.now(),
    );
    if (!loggedWaits.has(review.reviewId)) {
      loggedWaits.add(review.reviewId);
      deps.log(
        `Waiting to post the review of ${where}: a pending review of the user exists on the pull request`,
      );
    }
    return "go";
  }

  // エージェントの文を、書く文にして、関所にかける。
  async function passTextGate({
    review,
    postId,
    where,
  }: PostTarget): Promise<Step<RenderedReviewText>> {
    const rendered = textGate.render(review.report);
    const held = await textGate.gate(
      rendered,
      `${review.reviewId}:${review.headSha}`,
    );
    // 走査を終えられなかっただけなので、止めない。間を空けて、走査し直す。
    if (held === "leak_scan_failed") {
      deps.log(
        `Skipped the review of ${where} for now: the scan of secret values did not finish`,
      );
      return { kind: "next", next: "later" };
    }
    if (held !== undefined) {
      settle(review, postId, "held", held);
      return { kind: "next", next: "go" };
    }
    return { kind: "ok", value: rendered };
  }

  // 書く先の PR と、指摘を置く差分を読む。
  async function readPlace(target: PostTarget): Promise<Step<Place>> {
    const { review, postId } = target;
    const read = await readWritable(target);
    if (read.kind === "next") return read;
    const snapshot = read.value;
    if (review.requestedAt !== null) {
      // 人が頼んだ投稿は、今の PR についての文として読まれる。先頭が動いていたら、古い版についての文なので、書かない。
      const refused = judgeRequestedPost(snapshot, review.headSha);
      if (refused !== null) {
        settle(review, postId, "skipped", refused);
        return { kind: "next", next: "go" };
      }
    }
    const moved = snapshot.headSha !== review.headSha;
    if (review.report.findings.length === 0) {
      return { kind: "ok", value: { snapshot, moved, diff: new Map() } };
    }
    const diffRead = moved
      ? await readReviewedDiff(review, snapshot.baseRefName)
      : await readCurrentDiff(review);
    if (diffRead.kind === "next") return diffRead;
    return { kind: "ok", value: { snapshot, moved, diff: diffRead.value } };
  }

  // 書く直前に、設定と PR を読み直し、書く数の上限と間を確かめる。
  async function confirmBeforeWrite(
    target: PostTarget,
    readHeadSha: string,
    round: Round,
  ): Promise<Step<Confirmed>> {
    const settings = deps.settings.get();
    const posting =
      settings.pullRequestReviewPosting || target.review.requestedAt !== null;
    if (!settings.pullRequestReview || !posting) {
      return { kind: "next", next: "go" };
    }
    const full = await awaitWriteSlot(round, deps.pause);
    if (full !== undefined) return { kind: "next", next: full };
    const again = await readWritable(target);
    if (again.kind === "next") return again;
    // 読んでから書くまでに、PR の先頭が動いたら、差分と合わない。次の回に読み直す。
    if (again.value.headSha !== readHeadSha) {
      return { kind: "next", next: "later" };
    }
    return { kind: "ok", value: { settings, snapshot: again.value } };
  }

  async function compose(
    { review, postId, where }: PostTarget,
    rendered: RenderedReviewText,
    { snapshot, moved, diff }: Place,
    confirmed: Confirmed,
  ): Promise<Composed> {
    const { report } = review;
    const authorIsViewer = snapshot.authorId === snapshot.viewerId;
    const mode = judgePostMode({
      authorIsViewer,
      isCrossRepository: snapshot.isCrossRepository,
      // 準備のときの設定と、今の設定の、厳しい方に合わせる。
      draft: strictestDraft(review.draftPolicy, confirmed.settings.reviewDraft),
    });
    // 渡すかの記録を読めなくても、投稿は止めない。断りを書かずに、投稿する。
    const unhanded = await failures.guard<UnhandedFindings | null>(
      `unhanded|${review.reviewId}`,
      `Failed to tell whether the findings of the review of ${where} are handed off; posting without the note`,
      async () =>
        deps.unhandedFindings(review, confirmed.snapshot, confirmed.settings),
      null,
    );
    const placement = placeFindings(report.findings, diff);
    const { inline, comments } = lineCommentsOf(
      rendered,
      placement.inline,
      postId,
    );
    const spec = {
      textFindings: new Set(placement.text),
      inlineCount: comments.length,
      moved,
      unhanded,
      postId,
    };
    return {
      draft: mode === "draft",
      moved,
      inline,
      comments,
      body: bodyOf(review, rendered, spec),
      bodyOnly: bodyOf(review, rendered, {
        ...spec,
        textFindings: new Set(report.findings.keys()),
        inlineCount: 0,
      }),
      // 成功のステータスは、自分の同じリポジトリの PR だけに付ける。確かめていないことか、差分を読まなかったファイルか、片づいたと言えない前の指摘が残るレビューには、付けない。
      statusEligible:
        hasNoFindingsAndNoUnverified(report) &&
        (review.unreadFiles ?? []).length === 0 &&
        openPreviousCount(previousOf(review)) === 0 &&
        authorIsViewer &&
        !snapshot.isCrossRepository,
    };
  }

  // レビューを書く。行のコメントかコミットを断られたら、本文だけで、1回だけ書き直す。
  async function write(
    { review, postId, where }: PostTarget,
    composed: Composed,
    round: Round,
  ): Promise<Step<Written>> {
    const { repository, number, headSha } = review;
    const { draft, body, comments, bodyOnly } = composed;
    round.writes += 1;
    const answer = await deps.reviews.createReview({
      repository,
      number,
      commitId: headSha,
      body,
      draft,
      comments,
    });
    const fallback = answer.ok ? null : fallbackOf(answer.outcome, composed);
    if (fallback === null) return { kind: "ok", value: { answer, fallback } };
    // 書き直しも、1回の書き込みである。上限に達していれば、書き直さず、確かに断られた失敗にして、回を終える。
    // 何も書かれていないので、間を空けて、試し直せる。見送った原因はこちらの上限なので、試す回数には数えない。
    if ((await awaitWriteSlot(round, deps.pause)) === "full") {
      deps.store.fail(postId, "rejected", deps.clock.now(), {
        uncounted: true,
      });
      deps.log(
        `Did not write the review of ${where} again in the body for now: the writes of this round reached the limit`,
      );
      return { kind: "next", next: "full" };
    }
    round.writes += 1;
    const again = await deps.reviews.createReview({
      repository,
      number,
      commitId: fallback === "commit_rejected" ? null : headSha,
      body: bodyOnly,
      draft,
      comments: [],
    });
    return { kind: "ok", value: { answer: again, fallback } };
  }

  // 書けたと言えない答えを記録する。結果が分からないもの(`unknown`)は、書かれたかもしれない。
  function recordFailure(
    { postId, where }: PostTarget,
    outcome: WriteFailure,
    at: Date,
  ): Next {
    switch (outcome) {
      case "pending_exists":
        deps.store.release(postId, at);
        deps.log(
          `Waiting to post the review of ${where}: GitHub says that a pending review of the user exists`,
        );
        return "go";
      case "rate_limited":
        deps.store.fail(postId, "rate_limited", at);
        deps.log(
          `Stopped posting reviews to GitHub for a while: a rate limit on ${where}`,
        );
        return "backoff";
      case "unknown":
        deps.store.fail(postId, "unknown_outcome", at);
        deps.log(
          `Could not tell whether the review of ${where} was written: it is checked in a later round`,
        );
        return "go";
      case "rejected":
      case "unresolvable":
      case "commit_rejected":
        deps.store.fail(postId, "rejected", at);
        deps.log(`GitHub refused the review of ${where}`);
        return "go";
    }
  }

  // 書けたことを記録し、行のコメントの読み戻しと、ステータスまで進める。
  async function recordPosted(
    { review, postId, where }: PostTarget,
    created: CreatedReview,
    posted: {
      readonly reason: Written["fallback"];
      /** 書いた行のコメントの控え。本文だけに書き直したレビューは、空にする。 */
      readonly inline: readonly InlineFinding[];
      readonly statusEligible: boolean;
      readonly at: Date;
    },
    round: Round,
  ): Promise<Next> {
    const { report } = review;
    const draft = created.state === "PENDING";
    // ステータスを付ける予定は、書いた記録と同じトランザクションで書く。付ける前にサーバーが止まっても、次の回に拾う。
    deps.store.complete(
      postId,
      {
        draft,
        reason: posted.reason,
        inline: posted.inline,
        reviewId: created.databaseId,
        nodeId: created.nodeId,
        url: trustedReviewUrl(created.url, review.repository),
        statusDue: posted.statusEligible && !draft,
        supersedesStatus: stopsEarlierSuccess(report),
      },
      posted.at,
    );
    loggedWaits.delete(review.reviewId);
    deps.log(`Posted the review of ${where} (${draft ? "draft" : "sent"})`);
    // 指摘のないレビューは、書き終えたここで完了にする。行のコメントの読み戻しで回を終えても、完了にする機会が、ほかにないため。
    if (!draft) deps.cleanReviews.complete(review.workItemId);
    if (posted.inline.length > 0) {
      const readBack = await readBackComments(
        postId,
        review.repository,
        review.number,
        created.databaseId,
      );
      if (readBack === "backoff") return "backoff";
    } else {
      // 読み戻すものがないので、終えたことだけを記録する。
      deps.store.recordComments(postId, []);
    }
    // 付けられなくても、投稿は失敗にしない。
    return settleStatuses(round);
  }

  // 書く内容を用意する。関所か PR の確かめで止まれば、そこで終える。
  async function prepare(
    target: PostTarget,
    round: Round,
  ): Promise<Step<Composed>> {
    const rendered = await passTextGate(target);
    if (rendered.kind === "next") return rendered;
    const place = await readPlace(target);
    if (place.kind === "next") return place;
    const confirmed = await confirmBeforeWrite(
      target,
      place.value.snapshot.headSha,
      round,
    );
    if (confirmed.kind === "next") return confirmed;
    const composed = await compose(
      target,
      rendered.value,
      place.value,
      confirmed.value,
    );
    return { kind: "ok", value: composed };
  }

  // 書く権利を取って、書き、結果を記録する。
  async function claimAndWrite(
    target: PostTarget,
    composed: Composed,
    round: Round,
  ): Promise<Next> {
    const { review, postId } = target;
    // 権利は、GitHub を呼ぶ前に記録する。呼んだ後に止まっても、書いたかもしれないと分かり、二重に書かないため。
    const begun = deps.store.begin(
      { reviewId: review.reviewId, postId },
      deps.clock.now(),
      composed.inline,
      composed.moved,
    );
    if (begun.kind === "repository_unregistered") {
      settle(review, postId, "skipped", "repository_unregistered");
      return "go";
    }
    if (begun.kind !== "ok") return "go";
    const written = await write(target, composed, round);
    if (written.kind === "next") return written.next;
    const { answer, fallback } = written.value;
    const at = deps.clock.now();
    if (!answer.ok) return recordFailure(target, answer.outcome, at);
    return recordPosted(
      target,
      answer.value,
      {
        reason: fallback,
        inline: fallback === null ? composed.inline : [],
        statusEligible: composed.statusEligible,
        at,
      },
      round,
    );
  }

  // 1つのレビューの投稿を進める。手順の順番は、`docs/factory/pipeline.md` の「レビューの投稿」にある。
  async function postFor(
    review: PostableReview,
    round: Round,
    enabledAt: Date,
  ): Promise<Next> {
    const postId = review.postId ?? id();
    const now = deps.clock.now();
    if (!isReviewPostDue(review.post, now)) return "go";
    const expired = isExpired(review, now);
    if (review.post?.state === "unknown") {
      return settleUnknown(review, postId, round, expired);
    }
    const settled = settlementFromRecord(review, enabledAt, expired);
    if (settled !== undefined) {
      settle(review, postId, settled.state, settled.reason);
      return "go";
    }
    const target: PostTarget = {
      review,
      postId,
      productId:
        deps.workItems.findById(review.workItemId)?.effectiveProductId ?? null,
      where: `${review.repository}#${review.number}`,
    };
    const waiting = await holdForOwnPending(target, round);
    if (waiting !== undefined) return waiting;
    const prepared = await prepare(target, round);
    return prepared.kind === "next"
      ? prepared.next
      : claimAndWrite(target, prepared.value, round);
  }

  return async () => {
    const settings = deps.settings.get();
    const now = deps.clock.now();
    // 書き込みの途中で止まった印は、投稿が切れている間も、結果が分からないものにする。
    const abandoned = deps.store.abandonStale(
      now.getTime() - STALE_POSTING_MS,
      now,
    );
    if (abandoned > 0) {
      deps.log(
        `Marked ${abandoned} review post(s) as unknown: the server stopped before it wrote the result`,
      );
    }
    // 「PR のレビュー」か「レビューの投稿」が切れている間は、ふつうの投稿は何もしない。切れたことを見つけたら、入った時刻を忘れる。
    // 人が頼んだ投稿だけは、「レビューの投稿」が切れていても流す。「PR のレビュー」が切れていれば、それも流さない。
    if (!settings.pullRequestReview || !settings.pullRequestReviewPosting) {
      deps.store.disable();
    }
    if (!settings.pullRequestReview) return;
    const onlyRequested = !settings.pullRequestReviewPosting;
    if (backoff.isActive(now.getTime())) return;
    // 行のコメントを読み戻せなかった投稿を、先に読み直す。この回に書いた投稿を、続けて読み直さないため。
    for (const unread of deps.store.listUnreadComments()) {
      if (onlyRequested && !unread.requested) continue;
      const next = await failures.guard<Next>(
        `read_back|${unread.postId}`,
        `Failed to read back the comments of the review of ${unread.repository}#${unread.number}; going on`,
        () =>
          readBackComments(
            unread.postId,
            unread.repository,
            unread.number,
            unread.githubReviewId,
          ),
        "later",
      );
      if (next === "backoff") {
        backoff.start();
        return;
      }
    }
    const round: Round = { writes: 0, login: undefined, onlyRequested };
    // 付ける予定のステータスと、書いた下書きの行き先を、先に片づける。
    const statuses = await failures.guard<Next>(
      "statuses",
      "Failed to set the commit statuses of the reviews; going on",
      () => settleStatuses(round),
      "later",
    );
    if (statuses === "backoff") {
      backoff.start();
      return;
    }
    const drafts = await failures.guard<Next>(
      "drafts",
      "Failed to read back the draft reviews; going on",
      () => watchDrafts(now, round),
      "later",
    );
    if (drafts === "backoff") {
      backoff.start();
      return;
    }
    // 再レビューが片づいたと判断した、前の指摘のスレッドを解決する。下書きの読み戻しの後に流す。あなたが送った下書きを、同じ回に拾うため。
    // 失敗しても、レビューの投稿は、止めない。
    const resolved = await failures.guard<Next>(
      "resolve",
      "Failed to resolve the threads of the previous reviews; going on",
      () => deps.resolveThreads(round),
      "later",
    );
    if (resolved === "backoff") {
      backoff.start();
      return;
    }
    // 新しいレビューに置き換わった、前のレビューの本文を隠す。失敗しても、レビューの投稿は、止めない。
    const hidden = await failures.guard<Next>(
      "hide",
      "Failed to hide the superseded reviews; going on",
      () => deps.hideSuperseded(round),
      "later",
    );
    if (hidden === "backoff") {
      backoff.start();
      return;
    }

    // 切れている間は、入った時刻を書かない。人が頼んだレビューだけを流すので、この時刻は使われない。
    const enabledAt = onlyRequested ? now : deps.store.enabledAt(now);
    const reviews = deps.store
      .listPostable((reviewId) => {
        deps.log(`Left out the review ${reviewId}: a stored row is not valid`);
      })
      .filter((review) => !onlyRequested || review.requestedAt !== null);
    for (const review of reviews) {
      if (retries.isHeld(review.reviewId, deps.clock.now().getTime())) {
        continue;
      }
      // 1つのレビューの例外で、ほかのレビューの投稿を止めない。例外の文は、本文を含みうるので、ログに書かない。
      const next = await failures.guard<Next>(
        `post|${review.reviewId}`,
        `Failed to post the review ${review.reviewId} (${review.repository}#${review.number}); going on with the next review`,
        () => postFor(review, round, enabledAt),
        "later",
      );
      if (next === "later") retries.holdOff(review.reviewId);
      else retries.release(review.reviewId);
      if (next === "backoff") backoff.start();
      if (next === "backoff" || next === "full") return;
    }
  };
}
