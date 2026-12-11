import type { CiExposureSource } from "@/server/application/ports/ci-exposure-source";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type {
  GithubReviewPullRequests,
  PullRequestSnapshot,
} from "@/server/application/ports/github-review-pull-requests";
import type {
  CreatedReview,
  GithubReviews,
  ReviewDiff,
  ReviewLineComment,
  WriteResult,
} from "@/server/application/ports/github-reviews";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  PostableReview,
  ReviewPostStore,
} from "@/server/application/ports/review-post-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  MAX_WRITES_PER_ROUND,
  READ_RETRY_BASE_MS,
  READ_RETRY_MAX_MS,
  WRITE_PAUSE_MS,
} from "@/server/application/post-github-replies";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/receive-github-comments";
import { judgeReviewLabel } from "@/server/application/review-label";
import {
  judgeCommentWorkflows,
  strictestCommentVerdict,
} from "@/server/domain/ci-exposure";
import {
  type LocalNames,
  revealsLocalName,
} from "@/server/domain/github-reply";
import {
  readsVerdict,
  type ReviewFinding,
} from "@/server/domain/pull-request-review";
import { renderReplyBody } from "@/server/domain/reply-body";
import {
  canTryReviewPost,
  composeFindingComment,
  composeReviewBody,
  hasReviewMarker,
  judgePostMode,
  mentionLine,
  placeFindings,
  REVIEW_POST_WINDOW_MS,
  REVIEW_STATUS_CONTEXT,
  type ReviewPostReason,
  STALE_REVIEW_POSTING_MS,
  statusDescription,
  strictestDraft,
  trustedReviewUrl,
} from "@/server/domain/review-post";

export type PostPullRequestReviews = () => Promise<void>;

// 1つのレビューを進めた後の、続け方。
// - `go`: 次に進む
// - `later`: GitHub を読めなかったか、例外が出た。このレビューは、間を空けて試し直し、ほかのレビューに進む
// - `backoff`: 回数の上限に当たったので、回を終える
// - `full`: 書く数の上限に達したので、回を終える
type Next = "go" | "later" | "backoff" | "full";

// 1回の回で、GitHub に書いた数。
type Round = { writes: number };

// エージェントの文を、ふつうの文にしたもの(`renderReplyBody`)。
type Piece = { readonly text: string; readonly plain: string };

// レビューの、エージェントが書いた文のすべてを、ふつうの文にしたもの。
type Rendered = {
  readonly summary: Piece;
  readonly stopReason: Piece | null;
  readonly unverified: Piece | null;
  /** 指摘ごとに、重さと、行のコメントにするときの文と、本文に書くときの文(場所を添える)。報告の指摘と同じ並び。 */
  readonly findings: readonly {
    readonly severity: ReviewFinding["severity"];
    readonly inline: Piece;
    readonly body: Piece;
  }[];
};

/**
 * ファクトリーのレビューの結果を、GitHub に1つのレビューとして書くユースケースを作る。
 *
 * 書くのは、レビューの項目の結果だけである。承認も、変更の依頼もしない。送るときは `COMMENT` で、下書きは、あなたが GitHub で読んで送る。
 * 本文の枠と、行のコメントの枠は、ファクトリーが決める。エージェントの文は、ふつうの文にして(`renderReplyBody`)、枠の中に入れる。
 * 書く先(リポジトリ、PR、コミット)は、保存した記録だけで決める。エージェントの文からは決めない。
 * 「PR のレビュー」と「レビューの投稿」の両方が切れている間は、何もしない。切れたことを見つけたら、投稿が入った時刻を忘れる。
 * 入った時刻(`ReviewPostStore.enabledAt`)より前に終わったレビューは、投稿せずに記録する(`before_enabled`)。
 * レビューが終わってから `REVIEW_POST_WINDOW_MS` を過ぎたものも、投稿せずに記録する(`window_expired`)。
 *
 * 1つのレビューは、次の順に進める。
 * 1. 結果が分からない投稿(`unknown`)は、GitHub のあなたのレビューを読み、印を探す。見つかれば、書けたことにする。確かに書かれていなければ、書かれていない失敗にして、待つ長さの後に、試し直す。読み切れなければ、そのままにする
 * 2. 入った時刻と、期間を確かめる。外れたら、投稿しない(`skipped`)
 * 3. 読むだけのレビューが、作業のフォルダの外を読んだか、読んだ場所を確かめられなかったら、止める(`held`、`reads_outside`)。下書きでも書かない
 * 4. 関所: エージェントの文を、ふつうの文にする。外を指す URL があれば、止める(`url`)。この Mac のパスがあれば止める(`local_path`)。秘密の値の走査にかけ、見つかったか走査できなければ止める
 * 5. PR を読み直す。閉じられたか、マージされたか、読めなければ、投稿しない。リポジトリの ID が違うか、ラベルが外されたか、あなたが付けたと確かめられなければ、投稿しない
 * 6. ワークフローを読む。コメントで動くものがあるか、読めなければ、本文を外した枠だけを書く
 * 7. 本文に載る指摘は、GitHub の差分に照らして、行のコメントにするか、本文に書くかを決める(`placeFindings`)。PR の先頭が動いていれば、すべて本文に書く
 * 8. あなたの未送信のレビューが PR にあれば、呼ばずに待つ(`waiting_pending_review`)。毎回の回で、読み直す
 * 9. 書く直前に、設定と PR をもう一度読む。書く数の上限と、間を確かめて、投稿の権利を取る(`begin`)。GitHub を呼ぶ前に書くので、結果が分からない呼び出しは、試し直さない
 * 10. 書く。行のコメントが解決できないと断られたら、本文だけのレビューで、1回だけ書き直す。レビューするコミットを断られたら、コミットを指さずに、本文だけで書き直す
 * 11. 書けたら、行のコメントの ID を読み戻して記録する。読み戻せなければ、次の回に読み直す
 * 12. 指摘がなく、すぐ送ったレビューには、コミットに成功のステータスを付ける。付けられなくても、投稿は失敗にしない
 *
 * 確かに断られたら、数回まで間を空けて試し直す。結果が分からなければ、試し直さない。
 * 回数の上限に当たったら、`RATE_LIMIT_BACKOFF_MS` の間、問い合わせない。書き込みで当たったときは、試す回数に数えない。
 * 書き込みは、1回の回に `MAX_WRITES_PER_ROUND` 件までにし、続けて書く2つの間に `WRITE_PAUSE_MS` を置く。返信の投稿と同じ値である。
 * ログには、固定の文と、ID と区分だけを書く。レビューの本文と、見つかった値は書かない。
 *
 * @param deps 設定、投稿の記録、PR とレビューの ports、ワークフローを読む ports、秘密の値の走査、作業項目とプロダクト、この Mac の名前、時刻と待ちと ID の ports。
 *   `log` は、英語の1行を渡す。
 * @returns 1回分の投稿を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createPostPullRequestReviews(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: ReviewPostStore;
  readonly pullRequests: Pick<GithubReviewPullRequests, "readPullRequest">;
  readonly reviews: GithubReviews;
  readonly ciExposure: Pick<CiExposureSource, "readWorkflows">;
  readonly leaks: Pick<LeakScanner, "scanText">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly products: Pick<ProductRepository, "listIntakeProducts">;
  /** 本文に出してはいけない、この Mac のパスとユーザー名。 */
  readonly local: LocalNames;
  readonly clock: Clock;
  /** 続けて書く2つの間の待ち。ミリ秒を渡す。テストは、眠らずに長さだけを控える。 */
  readonly pause: (ms: number) => Promise<void>;
  readonly idGenerator: IdGenerator;
  readonly log: (message: string) => void;
}): PostPullRequestReviews {
  // 問い合わせの回数の上限に当たったときに、問い合わせを控える時刻(ミリ秒)。
  let backoffUntilMs = 0;
  // 読めなかったレビューの、続けて読めなかった回数と、次に試す時刻(ミリ秒)。メモリだけに持つ。
  const retries = new Map<string, { failures: number; untilMs: number }>();
  // 待っていることをログに書いたレビュー。書けたら、忘れる。同じ文を、毎回の回で書かないため。
  const loggedWaits = new Set<string>();

  function id(): string {
    return deps.idGenerator.generate();
  }

  function retryLater(reviewId: string): void {
    const failures = (retries.get(reviewId)?.failures ?? 0) + 1;
    const wait = Math.min(
      READ_RETRY_BASE_MS * 2 ** (failures - 1),
      READ_RETRY_MAX_MS,
    );
    retries.set(reviewId, {
      failures,
      untilMs: deps.clock.now().getTime() + wait,
    });
  }

  // 読めなかった理由から、続け方を決める。回数の上限なら、回を終える。
  function nextAfterReadFailure(failure: string): Next {
    return failure === "gh_rate_limited" ? "backoff" : "later";
  }

  // 本文の4つの関所のうち、止める理由を返す。止めなければ undefined。
  async function gate(
    rendered: Rendered,
  ): Promise<"local_path" | "leak_found" | "leak_scan_failed" | undefined> {
    const pieces = [
      rendered.summary,
      ...[rendered.stopReason, rendered.unverified].flatMap((piece) =>
        piece === null ? [] : [piece],
      ),
      ...rendered.findings.flatMap((finding) => [finding.inline, finding.body]),
    ];
    // 関所3。エスケープの前の文と、書く文の両方を確かめる。
    if (
      pieces.some(
        (piece) =>
          revealsLocalName(piece.plain, deps.local) ||
          revealsLocalName(piece.text, deps.local),
      )
    ) {
      return "local_path";
    }
    // 関所4。
    const result = await deps.leaks.scanText({
      title: rendered.summary.plain,
      body: pieces.map((piece) => piece.text).join("\n\n"),
      signal: new AbortController().signal,
    });
    if (result.kind === "found") return "leak_found";
    return result.kind === "failed" ? "leak_scan_failed" : undefined;
  }

  // エージェントが書いた文を、ふつうの文にする。外を指す URL があれば、止める印を返す。
  function render(review: PostableReview): Rendered | "url" {
    const { report, repository } = review;
    let held = false;
    const one = (text: string): Piece => {
      const rendered = renderReplyBody(text, repository);
      if (rendered.kind === "held") {
        held = true;
        return { text: "", plain: "" };
      }
      return { text: rendered.text, plain: rendered.plain };
    };
    const rendered: Rendered = {
      summary: one(report.summary),
      stopReason: report.stopReason === null ? null : one(report.stopReason),
      unverified:
        report.unverified.length === 0
          ? null
          : one(report.unverified.map((item) => `・${item}`).join("\n")),
      findings: report.findings.map((finding) => ({
        severity: finding.severity,
        inline: one(`${finding.title}\n\n${finding.body}`),
        body: one(
          `${finding.path}${finding.line === null ? "" : `:${finding.line}`}\n\n${finding.title}\n\n${finding.body}`,
        ),
      })),
    };
    return held ? "url" : rendered;
  }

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
  async function readBackComments(
    postId: string,
    repository: string,
    number: number,
    reviewId: number,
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
      deps.log(
        `Could not read back the comments of the review of ${repository}#${number}: the review is not readable`,
      );
      return "go";
    }
    deps.store.recordComments(postId, answer.value);
    return "go";
  }

  // 結果が分からない投稿を、あなたのレビューを読んで、確かめる。
  async function reconcile(
    review: PostableReview,
    postId: string,
  ): Promise<Next> {
    const where = `${review.repository}#${review.number}`;
    const answer = await deps.reviews.readViewerReviews(review.pullRequestId);
    if (!answer.ok) {
      deps.log(
        `Could not check whether the review of ${where} was written (${answer.failure})`,
      );
      return nextAfterReadFailure(answer.failure);
    }
    if (answer.value === null) return "go";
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
        },
        deps.clock.now(),
      );
      deps.log(`Found the review of ${where} that was written: it is posted`);
      return readBackComments(
        postId,
        review.repository,
        review.number,
        found.databaseId,
      );
    }
    // 読み切れなかったときは、印がないことを、書かれていない証拠にできない。
    if (!answer.value.complete) return "go";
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
    rendered: Rendered,
    spec: {
      readonly frameOnly: boolean;
      readonly textFindings: ReadonlySet<number>;
      readonly inlineCount: number;
      readonly clean: boolean;
      readonly mention: string | null;
      readonly moved: boolean;
      readonly postId: string;
    },
  ): string {
    const common = {
      mention: spec.mention,
      headSha: review.headSha,
      executed: review.report.executed,
      moved: spec.moved,
      postId: spec.postId,
    };
    // 本文を外した枠は、概要も、指摘も、確かめていないことも、動かさなかった理由も、持たない。
    if (spec.frameOnly) {
      return composeReviewBody({
        ...common,
        stopReason: null,
        summary: null,
        unverified: null,
        clean: false,
        findings: [],
        inlineCount: 0,
      });
    }
    return composeReviewBody({
      ...common,
      stopReason: rendered.stopReason?.text ?? null,
      summary: rendered.summary.text,
      unverified: rendered.unverified?.text ?? null,
      clean: spec.clean,
      findings: rendered.findings.flatMap((finding, index) =>
        spec.textFindings.has(index)
          ? [{ severity: finding.severity, text: finding.body.text }]
          : [],
      ),
      inlineCount: spec.inlineCount,
      postId: spec.postId,
    });
  }

  async function postFor(
    review: PostableReview,
    round: Round,
    enabledAt: Date,
  ): Promise<Next> {
    const where = `${review.repository}#${review.number}`;
    const postId = review.postId ?? id();
    // 結果が分からない投稿は、書き直す前に、書かれていないかを確かめる。
    if (review.post?.state === "unknown") return reconcile(review, postId);
    const now = deps.clock.now();
    // 確かに断られた投稿は、待つ長さの前に、読み直さない。
    if (!canTryReviewPost(review.post, now)) return "go";
    // 実行を始めた時刻で比べる。実行の間に投稿を入れても、その実行の結果は書かない。
    if (review.startedAt.getTime() < enabledAt.getTime()) {
      settle(review, postId, "skipped", "before_enabled");
      return "go";
    }
    if (now.getTime() - review.finishedAt.getTime() > REVIEW_POST_WINDOW_MS) {
      settle(review, postId, "skipped", "window_expired");
      return "go";
    }
    // 読むだけのレビューが、作業のフォルダの外を読んだか、確かめられなければ、下書きでも書かない。
    // 1回も読んでいない実行も、確かめの欠落を疑って、書かない。
    if (review.mode === "read_only") {
      const verdict = readsVerdict(review.reads);
      if (verdict !== "confined") {
        settle(
          review,
          postId,
          "held",
          verdict === "outside" ? "reads_outside" : "reads_unconfirmed",
        );
        return "go";
      }
    }
    const rendered = render(review);
    if (rendered === "url") {
      settle(review, postId, "held", "url");
      return "go";
    }
    const held = await gate(rendered);
    if (held !== undefined) {
      settle(review, postId, "held", held);
      return "go";
    }
    const item = deps.workItems.findById(review.workItemId);
    const productId = item?.effectiveProductId ?? null;
    const checked = await check(review, productId);
    if (checked.kind === "next") return checked.next;
    if (checked.kind === "skip") {
      settle(review, postId, "skipped", checked.reason);
      return "go";
    }
    const { snapshot } = checked;
    const moved = snapshot.headSha !== review.headSha;

    // 関所1。既定のブランチと、PR の先頭の、ワークフローを読む。厳しい方に合わせる。
    const verdicts: ReturnType<typeof judgeCommentWorkflows>[] = [];
    for (const commit of [undefined, snapshot.headSha]) {
      const workflows = await deps.ciExposure.readWorkflows(
        review.repository,
        commit,
      );
      if (!workflows.ok) {
        deps.log(
          `Skipped the review of ${where} for now: could not read the workflows (${workflows.failure})`,
        );
        return nextAfterReadFailure(workflows.failure);
      }
      verdicts.push(judgeCommentWorkflows(workflows.value));
    }
    const verdict = strictestCommentVerdict(verdicts);
    const frameOnly =
      verdict === "clear"
        ? null
        : verdict === "comment_workflow"
          ? "comment_workflow"
          : "workflow_unreadable";

    // 行のコメントにできるかを、GitHub の差分に照らして決める。先頭が動いたレビューと、本文を外した枠は、差分を読まない。
    const { report } = review;
    let diff: ReviewDiff = new Map();
    if (frameOnly === null && !moved && report.findings.length > 0) {
      const read = await deps.reviews.readDiff(
        review.repository,
        review.number,
      );
      if (!read.ok) {
        deps.log(
          `Skipped the review of ${where} for now: could not read the diff (${read.failure})`,
        );
        return nextAfterReadFailure(read.failure);
      }
      if (read.value === null) {
        deps.log(
          `Skipped the review of ${where} for now: the diff is not readable`,
        );
        return "later";
      }
      diff = read.value;
    }

    // あなたの未送信のレビューが PR にあれば、GitHub は、レビューを書かせない。呼ばずに待つ。
    const own = await deps.reviews.readViewerReviews(review.pullRequestId);
    if (!own.ok) {
      deps.log(
        `Skipped the review of ${where} for now: could not read the reviews (${own.failure})`,
      );
      return nextAfterReadFailure(own.failure);
    }
    if (own.value?.reviews.some((candidate) => candidate.state === "PENDING")) {
      deps.store.settle(
        { reviewId: review.reviewId, postId },
        { state: "waiting_pending_review", reason: null },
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

    // 書く直前の確かめ。設定が切れていないか。書く数の上限。間を空けて、PR を読み直す。
    const settings = deps.settings.get();
    if (!settings.pullRequestReview || !settings.pullRequestReviewPosting) {
      return "go";
    }
    if (round.writes >= MAX_WRITES_PER_ROUND) return "full";
    if (round.writes > 0) await deps.pause(WRITE_PAUSE_MS);
    const again = await check(review, productId);
    if (again.kind === "next") return again.next;
    if (again.kind === "skip") {
      settle(review, postId, "skipped", again.reason);
      return "go";
    }
    // 読んでから書くまでに、PR の先頭が動いたら、差分と合わない。この回は書かず、次の回に読み直す。
    if (again.snapshot.headSha !== snapshot.headSha) return "later";

    // 書く内容を決める。
    const authorIsViewer = snapshot.authorId === snapshot.viewerId;
    const mode = judgePostMode({
      authorIsViewer,
      isCrossRepository: snapshot.isCrossRepository,
      // 準備のときの設定と、今の設定の、厳しい方に合わせる。
      draft: strictestDraft(review.draftPolicy, settings.reviewDraft),
    });
    const mention = mentionLine(settings.reviewMention, snapshot.viewerLogin, {
      login: snapshot.authorLogin,
      isViewer: authorIsViewer,
    });
    const clean =
      !report.unstructured && !report.truncated && report.findings.length === 0;
    const placement =
      frameOnly === null
        ? placeFindings(report.findings, diff)
        : { inline: [], text: [] };
    const inlineAt = new Map(
      placement.inline.map((place) => [place.index, place]),
    );
    const comments = rendered.findings.flatMap(
      (finding, index): ReviewLineComment[] => {
        const place = inlineAt.get(index);
        return place === undefined
          ? []
          : [
              {
                path: place.path,
                line: place.line,
                body: composeFindingComment({
                  severity: finding.severity,
                  text: finding.inline.text,
                  postId,
                }),
              },
            ];
      },
    );
    const spec = {
      frameOnly: frameOnly !== null,
      textFindings: new Set(placement.text),
      inlineCount: comments.length,
      clean,
      mention,
      moved,
      postId,
    };
    const body = bodyOf(review, rendered, spec);
    // 行のコメントが解決できないと断られたときに書き直す、本文だけのレビュー。すべての指摘を、本文に書く。
    const bodyOnly = bodyOf(review, rendered, {
      ...spec,
      textFindings: new Set(report.findings.keys()),
      inlineCount: 0,
    });

    const begun = deps.store.begin(
      { reviewId: review.reviewId, postId },
      deps.clock.now(),
    );
    if (begun.kind === "repository_unregistered") {
      settle(review, postId, "skipped", "repository_unregistered");
      return "go";
    }
    if (begun.kind !== "ok") return "go";

    // 書く。1回目で、行のコメントか、レビューするコミットを断られたら、本文だけで、1回だけ書き直す。
    round.writes += 1;
    let reason: ReviewPostReason | null = frameOnly;
    let answer: WriteResult<CreatedReview> = await deps.reviews.createReview({
      repository: review.repository,
      number: review.number,
      commitId: review.headSha,
      body,
      draft: mode === "draft",
      comments,
    });
    let fallbackOf: "body_only" | "commit_rejected" | null = null;
    if (!answer.ok) {
      if (answer.outcome === "unresolvable" && comments.length > 0) {
        fallbackOf = "body_only";
      } else if (answer.outcome === "commit_rejected") {
        fallbackOf = "commit_rejected";
      }
    }
    if (fallbackOf !== null) {
      reason = reason ?? fallbackOf;
      round.writes += 1;
      await deps.pause(WRITE_PAUSE_MS);
      answer = await deps.reviews.createReview({
        repository: review.repository,
        number: review.number,
        commitId: fallbackOf === "commit_rejected" ? null : review.headSha,
        body: bodyOnly,
        draft: mode === "draft",
        comments: [],
      });
    }
    const at = deps.clock.now();
    if (!answer.ok) {
      switch (answer.outcome) {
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
    const created = answer.value;
    const draft = created.state === "PENDING";
    deps.store.complete(
      postId,
      {
        draft,
        reason,
        reviewId: created.databaseId,
        nodeId: created.nodeId,
        url: trustedReviewUrl(created.url, review.repository),
      },
      at,
    );
    loggedWaits.delete(review.reviewId);
    deps.log(`Posted the review of ${where} (${draft ? "draft" : "sent"})`);
    // 行のコメントを書いていなければ、読み戻すものがない。書き終えたことだけを記録する。
    if (fallbackOf === null && comments.length > 0) {
      const readBack = await readBackComments(
        postId,
        review.repository,
        review.number,
        created.databaseId,
      );
      if (readBack === "backoff") return "backoff";
    } else {
      deps.store.recordComments(postId, []);
    }
    // 指摘がなく、すぐ送ったレビューにだけ、成功のステータスを付ける。付けられなくても、投稿は失敗にしない。
    if (clean && frameOnly === null && !draft) {
      round.writes += 1;
      await deps.pause(WRITE_PAUSE_MS);
      const status = await deps.reviews.setSuccessStatus({
        repository: review.repository,
        sha: review.headSha,
        context: REVIEW_STATUS_CONTEXT,
        description: statusDescription(review.headSha),
      });
      deps.store.recordStatus(postId, status.ok ? "success" : "failed");
      if (!status.ok) {
        deps.log(
          `Could not set the status of the review of ${where} (${status.outcome})`,
        );
        if (status.outcome === "rate_limited") return "backoff";
      }
    }
    return "go";
  }

  return async () => {
    const settings = deps.settings.get();
    // 「PR のレビュー」が切れている間も、投稿は何もしない。切れたことを見つけたら、入った時刻を忘れる。
    if (!settings.pullRequestReview || !settings.pullRequestReviewPosting) {
      deps.store.disable();
      return;
    }
    const now = deps.clock.now();
    if (now.getTime() < backoffUntilMs) return;
    const abandoned = deps.store.abandonStale(
      now.getTime() - STALE_REVIEW_POSTING_MS,
      now,
    );
    if (abandoned > 0) {
      deps.log(
        `Marked ${abandoned} review post(s) as unknown: the server stopped before it wrote the result`,
      );
    }
    // 行のコメントを読み戻せなかった投稿を、先に読み直す。この回に書いた投稿を、続けて読み直さないため。
    for (const unread of deps.store.listUnreadComments()) {
      const next = await readBackComments(
        unread.postId,
        unread.repository,
        unread.number,
        unread.githubReviewId,
      ).catch((): Next => "later");
      if (next === "backoff") {
        backoffUntilMs = deps.clock.now().getTime() + RATE_LIMIT_BACKOFF_MS;
        return;
      }
    }

    const enabledAt = deps.store.enabledAt(now);
    const reviews = deps.store.listPostable((reviewId) => {
      deps.log(`Left out the review ${reviewId}: a stored row is not valid`);
    });
    const round: Round = { writes: 0 };
    for (const review of reviews) {
      const hold = retries.get(review.reviewId);
      if (hold !== undefined && deps.clock.now().getTime() < hold.untilMs) {
        continue;
      }
      // 1つのレビューの例外で、ほかのレビューの投稿を止めない。例外の文は、本文を含みうるので、ログに書かない。
      const next = await postFor(review, round, enabledAt).catch((): Next => {
        deps.log(
          `Failed to post the review ${review.reviewId} (${review.repository}#${review.number}); going on with the next review`,
        );
        return "later";
      });
      if (next === "later") retryLater(review.reviewId);
      else retries.delete(review.reviewId);
      if (next === "backoff") {
        backoffUntilMs = deps.clock.now().getTime() + RATE_LIMIT_BACKOFF_MS;
      }
      if (next === "backoff" || next === "full") return;
    }
  };
}
