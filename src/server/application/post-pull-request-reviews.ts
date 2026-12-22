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

// 書いた下書きを、あなたが送ったか捨てたかを読み戻す間隔(ミリ秒)。1つの下書きにつき、これより短い間隔では読まない。
const DRAFT_CHECK_INTERVAL_MS = 15 * 60 * 1000;

// 1回の回の値。GitHub に書いた数と、読んだログイン名(回の間だけ覚える)。
// `onlyRequested` は、「レビューの投稿」が切れていて、人が頼んだレビューの投稿だけを片付ける回か。
type Round = {
  writes: number;
  login: string | undefined;
  readonly onlyRequested: boolean;
};

// 指摘を置く差分を読んだ結果。読めなければ、回の続け方を持つ。
type DiffRead =
  | { readonly kind: "read"; readonly diff: ReviewDiff }
  | { readonly kind: "next"; readonly next: Next };

/** 読んだ場所を確かめられなかった判定ごとの、止める理由。 */
const READS_HELD_REASONS = {
  outside: "reads_outside",
  unknown_form: "reads_unknown_form",
  unconfirmed: "reads_unconfirmed",
} as const;

/**
 * ファクトリーのレビューの結果を、GitHub に1つのレビューとして書くユースケースを作る。
 *
 * 書くのは、レビューの項目の結果だけである。承認も、変更の依頼もしない。送るときは `COMMENT` で、下書きは、あなたが GitHub で読んで送る。
 * 本文の枠と、行のコメントの枠は、ファクトリーが決める。エージェントの文は、Markdown のまま、枠の中に入れる(`PostTextPreparer.prepare`)。書き換えるものは、`docs/factory/pipeline.md` の「レビューの投稿」の本文の項に挙げた、決まったものだけである。
 * 書く先(リポジトリ、PR、コミット)は、保存した記録だけで決める。エージェントの文からは決めない。
 * 「PR のレビュー」か「レビューの投稿」が切れている間は、何もしない。切れたことを見つけたら、投稿が入った時刻を忘れる。
 * 入った時刻(`ReviewPostStore.enabledAt`)より前に終わったレビューは、投稿せずに記録する(`before_enabled`)。
 * レビューが終わってから `POST_WINDOW_MS` を過ぎたものも、投稿せずに記録する(`window_expired`)。
 * 例外は、人が「GitHub に投稿する」を頼んだレビュー(`PostableReview.requestedAt`)である。人が押したことが、この1件の同意なので、「レビューの投稿」が切れていても書く。入った時刻には縛られず、期間は、頼んだ時刻から数える。
 * 「PR のレビュー」が切れていれば、頼んだレビューも書かない。頼みは残り、入れ直した回に、期間(頼んだ時刻から数える)の中なら書き、過ぎていれば `window_expired` にする。
 * 書き終えた(下書きでなく、送った)レビューには、指摘のないレビューの項目を完了にする関数を呼ぶ(`CleanReviewCompletion`)。呼ぶのは、書けたとき、結果が分からなかった投稿を見つけたとき、下書きをあなたが送ったときである。完了にするかは、その関数が決める。
 * 項目を完了にしたら、頼みは取り下げたものとして、書かない(`ReviewPostStore.listPostable`)。書く関所(本文の関所、読んだ場所、秘密の値の走査、PR とラベルの確かめ、下書きにするか、書く数の上限、試し直し)は、ふつうの投稿と同じである。
 * 頼んだ後に、PR の先頭がレビューした版から動いていれば、書かずに記録する(`head_moved`)。ふつうの投稿は、動いたと断って、レビューした版に対して書くが、人が頼んだ投稿は、今の PR についての文として読まれるためである。
 * 「レビューの投稿」が切れている回は、頼んだレビューの後始末(ステータス、下書きの読み戻し、行のコメントの読み戻し)だけを流す。
 *
 * 1つのレビューは、次の順に進める。
 * 1. 試せない投稿(確かに断られて、待つ長さの前、もう確かめないと決めたもの)は、飛ばす。結果が分からない投稿(`unknown`)は、GitHub のあなたのレビューを読み、印を探す。見つかれば、書けたことにする。確かに書かれていなければ、書かれていない失敗にして、待つ長さの後に、試し直す。読み切れなければ、そのままにする。期間を過ぎても確かめられなければ、もう確かめない(`unknown_expired`)
 * 2. 実行を始めた時刻と、入った時刻を比べる。期間も確かめる。外れたら、投稿しない(`skipped`)。未送信のレビューを待つ間に期間を過ぎたときは、`waiting_expired` にする
 * 3. 読むだけのレビューが、作業のフォルダの外を読んだら、止める(`held`、`reads_outside`)。出力に知らない形があれば(`reads_unknown_form`)、道具の呼び出しと結果が結べないか、確かめが実行まで届いていなければ(`reads_unconfirmed`)、止める。下書きでも書かない
 * 4. あなたの未送信のレビューが PR にあれば、呼ばずに待つ(`waiting_pending_review`)。待たせているのが、ファクトリーが前に書いた下書きなら、そう記録する(`factory_draft`)。待つ間は、PR だけを読み直し、ワークフローも差分も秘密の値の走査も読まない。毎回の回で、読み直す
 * 5. 関所: エージェントの文を、書く文にする(`PostTextPreparer.prepare`)。書き換えが落ち着かなければ止める(`mention_found`)。この Mac のフォルダのパスは、短い名前に書き換える。書き換えても、この Mac のパスかユーザー名が残れば止める(`local_path`)。秘密の値の走査にかけ、見つかったら止める。走査を終えられなかったときは、止めずに、間を空けて、走査し直す。通った文は、覚えて、走査し直さない
 * 6. PR を読み直す。閉じられたか、マージされたか、読めなければ、投稿しない。リポジトリの ID か名前が違うか、ラベルが外されたか、あなたが付けたと確かめられなければ、投稿しない
 * 7. 本文に載る指摘は、GitHub の差分に照らして、行のコメントにするか、本文に書くかを決める(`placeFindings`)。PR の先頭が動いていれば、レビューした版の差分に照らす。その版を比べられないとき(取り込み先の名前がない、GitHub が断った、読めなかった)は、待たずに、すべて本文に書く。動いた後の行のコメントは、なくても投稿できるためである。gh 全体が使えないとき(回数の上限、gh の不在、ログインとトークンの不足)だけは、次の回に読み直す
 * 8. 書く直前に、設定と PR をもう一度読む。渡さずに残る指摘があれば、本文に件数と理由を書く(`FindUnhandedFindings`)。指摘を渡す段は投稿の後に流れるので、同じ判断を先に求める。書く数の上限と、間を確かめて、投稿の権利を取る(`begin`)。GitHub を呼ぶ前に書くので、結果が分からない呼び出しは、試し直さない。書き方(下書きか)は、準備のときの設定と、今の設定の、厳しい方で決める
 * 9. 書く。行のコメントが解決できないと断られたら、本文だけのレビューで、1回だけ書き直す。レビューするコミットを断られたら、PR の先頭が動いたと読んで確かめたときだけ、コミットを指さずに、本文だけで書き直す。動いていなければ、失敗にする
 * 10. 書けたら、行のコメントの ID を読み戻して記録する。読み戻せなければ、次の回に読み直す。レビューが消えていれば、行のコメントはなかったと記録して、読み戻しを終える
 * 11. 自分の同じリポジトリの PR に、すぐ送った、最後まで終えた、指摘も確かめていないこともないレビューには、コミットに成功のステータスを付ける予定を、書いた記録と同じトランザクションで書く。付けられなくても、投稿は失敗にしない。指摘のあるレビュー(決まった形にならなかったものと、長さで切ったものを含む)を書いたときは、同じ版の、前の成功を、保留に書き換える予定にし、付ける前の成功の予定は取りやめる。予定は、回の初めにも拾う。成功を付ける直前に、同じ版に、あとから終わった、指摘のある報告(止めたか失敗したか、投稿していないものも含む)がないかを確かめ、あれば付けない。予定になってから3日を過ぎたら、もう試さない。保留への書き換えを確かに断られたら、成功が残っていると記録する(`pending_failed`)
 *
 * 回の初めに、付ける予定のステータスと、書いた下書きを、先に片づける。下書きは、あなたが送ったか(`posted`)、捨てたか(`discarded`)を、間を空けて読み戻す。
 * その後に、再レビューが片づいたと判断した、前の指摘のスレッドを解決する(`ResolveSettledReviewThreads`)。送った再レビューのものだけである。書く数は、レビューの書き込みと合わせて数える。失敗は、投稿を止めない。
 * 続けて、新しいレビューに置き換わった、前のレビューの本文を隠す(`HideSupersededReviews`)。この回に書いたレビューの前のものは、次の回に隠す。
 * 確かに断られたら、数回まで間を空けて試し直す。結果が分からなければ、試し直さない。
 * 回数の上限に当たったら、`RATE_LIMIT_BACKOFF_MS` の間、問い合わせない。書き込みで当たったときは、試す回数に数えない。
 * 書き込みは、1回の回に `MAX_WRITES_PER_ROUND` 件までにし、続けて書く2つの間に `WRITE_PAUSE_MS` を置く。値は、返信の投稿と同じだが、数は、別に数える。
 * ログには、固定の文と、ID と区分だけを書く。レビューの本文と、見つかった値は書かない。
 * 段が投げたときは、段と、例外の名前と code だけを書いて、続ける(`createFailureNotes`)。同じ失敗が続く間は、書き直さない。
 *
 * @param deps 設定、投稿の記録、PR とレビューの ports、秘密の値の走査、作業項目とプロダクト、この Mac の名前、時刻と待ちと ID の ports。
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
  /** レビューが GitHub に届いた(下書きでなく、送った)ときに、指摘のないレビューの項目を完了にする。投げない。 */
  readonly cleanReviews: Pick<CleanReviewCompletion, "complete">;
  /** 元の項目の修正に渡さずに残る指摘を答える。本文に、件数と理由を書くため。 */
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
  const failures = createFailureNotes(deps.log);

  function id(): string {
    return deps.idGenerator.generate();
  }

  // 読めなかった理由から、続け方を決める。回数の上限なら、回を終える。
  function nextAfterReadFailure(failure: string): Next {
    return failure === "gh_rate_limited" ? "backoff" : "later";
  }

  // 本文の関所。指摘を元の項目に渡す段と、同じものを使う(`createReviewTextGate`)。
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
        },
        deps.clock.now(),
      );
      deps.log(`Found the review of ${where} that was written: it is posted`);
      if (found.state !== "PENDING")
        deps.cleanReviews.complete(review.workItemId);
      return readBackComments(
        postId,
        review.repository,
        review.number,
        found.databaseId,
        true,
      );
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
  async function readCurrentDiff(review: PostableReview): Promise<DiffRead> {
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
    return { kind: "read", diff: read.value };
  }

  // レビューした版の差分を、取り込み先のブランチと比べて読む。PR の先頭が動いた後に使う。
  // 動いた後の行のコメントは、返信できるスレッドを足すだけで、なくても投稿はできる。投稿を、行のコメントのために止めない。
  // そのため、比べられないとき(取り込み先の名前がない、GitHub が断った、読めなかった)は、空の差分で答える。指摘は、すべて本文に書く。
  // 例外は、gh 全体が今は使えないとき(回数の上限、gh の不在、ログインとトークンの不足)で、間を空けて、次の回に読み直す。
  // ネットワークが落ちているときは、書く直前の PR の読み直し(`check`)が止めるので、盲目に書くことはない。
  async function readReviewedDiff(
    review: PostableReview,
    baseRefName: string | null,
  ): Promise<DiffRead> {
    const where = `${review.repository}#${review.number}`;
    const none: DiffRead = { kind: "read", diff: new Map() };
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
    return { kind: "read", diff: read.value };
  }

  async function postFor(
    review: PostableReview,
    round: Round,
    enabledAt: Date,
  ): Promise<Next> {
    const where = `${review.repository}#${review.number}`;
    const postId = review.postId ?? id();
    const now = deps.clock.now();
    // 確かに断られた投稿は、待つ長さの前に、読み直さない。もう確かめない投稿も、読まない。
    if (!isReviewPostDue(review.post, now)) return "go";
    // 期間は、レビューが終わった時刻から数える。人が頼んだレビューは、頼んだ時刻から数える。
    const expired =
      now.getTime() -
        reviewPostWindowStart(review.finishedAt, review.requestedAt).getTime() >
      POST_WINDOW_MS;
    // 結果が分からない投稿は、書き直す前に、書かれていないかを確かめる。期間を過ぎても確かめられなければ、もう確かめない。
    if (review.post?.state === "unknown") {
      const outcome = await reconcile(review, postId, round);
      if (outcome !== "unresolved") return outcome;
      if (expired) {
        deps.store.expireUnknown(postId, deps.clock.now());
        deps.log(
          `Gave up checking whether the review of ${where} was written: the period has passed`,
        );
      }
      return "go";
    }
    // 実行を始めた時刻で比べる。実行の間に投稿を入れても、その実行の結果は書かない。
    // 人が頼んだレビューは、頼んだこと自体が同意なので、さかのぼって書く。
    if (
      review.requestedAt === null &&
      review.startedAt.getTime() < enabledAt.getTime()
    ) {
      settle(review, postId, "skipped", "before_enabled");
      return "go";
    }
    if (expired) {
      // 未送信のレビューを待つ間に過ぎたときは、そう伝える。
      settle(
        review,
        postId,
        "skipped",
        review.post?.state === "waiting_pending_review"
          ? "waiting_expired"
          : "window_expired",
      );
      return "go";
    }
    // 読むだけのレビューが、作業のフォルダの外を読んだか、確かめられなければ、下書きでも書かない。
    // 1回も読んでいない実行も、確かめの欠落を疑って、書かない。
    const unconfined = unconfinedReads(review.mode, review.reads);
    if (unconfined !== null) {
      settle(review, postId, "held", READS_HELD_REASONS[unconfined]);
      return "go";
    }
    const item = deps.workItems.findById(review.workItemId);
    const productId = item?.effectiveProductId ?? null;

    // あなたの未送信のレビューが PR にあれば、GitHub は、レビューを書かせない。呼ばずに待つ。
    // 待つだけの回は、差分も、秘密の値の走査も、読まない。軽い問い合わせの後に、すぐ待つ。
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
    if (pending.length > 0) {
      // 待つ間も、PR が閉じられたかなどは、確かめる。
      const waiting = await check(review, productId);
      if (waiting.kind === "next") return waiting.next;
      if (waiting.kind === "skip") {
        settle(review, postId, "skipped", waiting.reason);
        return "go";
      }
      deps.store.settle(
        { reviewId: review.reviewId, postId },
        {
          state: "waiting_pending_review",
          // 待たせているのが、ファクトリーが前に書いた下書きなら、そう伝える。
          reason: pending.some((candidate) =>
            isFactoryReviewBody(candidate.body),
          )
            ? "factory_draft"
            : null,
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

    const rendered = textGate.render(review.report);
    const held = await textGate.gate(
      rendered,
      `${review.reviewId}:${review.headSha}`,
    );
    // 秘密の値の走査を終えられなかったときは、止めない。間を空けて、走査し直す。
    if (held === "leak_scan_failed") {
      deps.log(
        `Skipped the review of ${where} for now: the scan of secret values did not finish`,
      );
      return "later";
    }
    if (held !== undefined) {
      settle(review, postId, "held", held);
      return "go";
    }
    const checked = await check(review, productId);
    if (checked.kind === "next") return checked.next;
    if (checked.kind === "skip") {
      settle(review, postId, "skipped", checked.reason);
      return "go";
    }
    const { snapshot } = checked;
    // 人が頼んだ投稿は、先頭が動いていたら書かない。レビューは、古い版についての文である。
    if (review.requestedAt !== null) {
      const refused = judgeRequestedPost(snapshot, review.headSha);
      if (refused !== null) {
        settle(review, postId, "skipped", refused);
        return "go";
      }
    }
    const moved = snapshot.headSha !== review.headSha;

    // 行のコメントにできるかを、GitHub の差分に照らして決める。
    // 先頭が動いたレビューは、PR の今の差分ではなく、レビューした版の差分に照らす。
    // 行のコメントは、返信できるスレッドになり、返信が再レビューを始める。本文の指摘には、返信できない。
    const { report } = review;
    let diff: ReviewDiff = new Map();
    if (report.findings.length > 0) {
      const read = moved
        ? await readReviewedDiff(review, snapshot.baseRefName)
        : await readCurrentDiff(review);
      if (read.kind === "next") return read.next;
      diff = read.diff;
    }

    // 書く直前の確かめ。設定が切れていないか。書く数の上限。間を空けて、PR を読み直す。
    const settings = deps.settings.get();
    if (
      !settings.pullRequestReview ||
      (!settings.pullRequestReviewPosting && review.requestedAt === null)
    ) {
      return "go";
    }
    const full = await awaitWriteSlot(round, deps.pause);
    if (full !== undefined) return full;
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
    // 成功のステータスは、自分の同じリポジトリの PR だけに付ける。確かめていないことか、片づいたと言えない前の指摘が残るレビューには、付けない。
    const statusEligible =
      hasNoFindingsAndNoUnverified(report) &&
      openPreviousCount(previousOf(review)) === 0 &&
      authorIsViewer &&
      !snapshot.isCrossRepository;
    // 渡すかの記録を読めなくても、投稿は止めない。断りを書かずに、投稿する。
    const unhanded = await failures.guard<UnhandedFindings | null>(
      `unhanded|${review.reviewId}`,
      `Failed to tell whether the findings of the review of ${where} are handed off; posting without the note`,
      async () => deps.unhandedFindings(review, again.snapshot, settings),
      null,
    );
    const placement = placeFindings(report.findings, diff);
    const inlineAt = new Map(
      placement.inline.map((place) => [place.index, place]),
    );
    // 渡す行のコメントと、その控え。同じ順に並べる。
    // 控えは、書いた後に行のコメントを読み戻すときに、コメントを指摘に結ぶために、GitHub を呼ぶ前に記録に書く。
    const inline: InlineFinding[] = [];
    const comments = rendered.findings.flatMap(
      (finding, index): ReviewLineComment[] => {
        const place = inlineAt.get(index);
        if (place === undefined) return [];
        inline.push(place);
        return [
          {
            path: place.path,
            line: place.line,
            body: composeFindingComment({
              label: finding.label,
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
    const spec = {
      textFindings: new Set(placement.text),
      inlineCount: comments.length,
      moved,
      unhanded,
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
      inline,
      moved,
    );
    if (begun.kind === "repository_unregistered") {
      settle(review, postId, "skipped", "repository_unregistered");
      return "go";
    }
    if (begun.kind !== "ok") return "go";

    // 書く。1回目で、行のコメントを断られたら、本文だけで、1回だけ書き直す。
    // レビューするコミットを断られたときは、PR の先頭が、レビューしたコミットから動いたと、読んで確かめたときだけ、コミットを指さずに書き直す。
    round.writes += 1;
    let reason: ReviewPostReason | null = null;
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
      } else if (answer.outcome === "commit_rejected" && moved) {
        fallbackOf = "commit_rejected";
      }
    }
    if (fallbackOf !== null) {
      // 書き直しも、1回の書き込みである。上限に達していれば、書き直さず、確かに断られた失敗にして、回を終える。
      // 何も書かれていないので、間を空けて、試し直せる。見送った原因はこちらの上限なので、試す回数には数えない。
      if ((await awaitWriteSlot(round, deps.pause)) === "full") {
        deps.store.fail(postId, "rejected", deps.clock.now(), {
          uncounted: true,
        });
        deps.log(
          `Did not write the review of ${where} again in the body for now: the writes of this round reached the limit`,
        );
        return "full";
      }
      reason = fallbackOf;
      round.writes += 1;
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
    // ステータスを付ける予定は、書いた記録と同じトランザクションで書く。付ける前にサーバーが止まっても、次の回に拾う。
    deps.store.complete(
      postId,
      {
        draft,
        reason,
        // 本文だけに書き直したレビューは、行のコメントを持たない。控えも、そう書く。
        inline: fallbackOf === null ? inline : [],
        reviewId: created.databaseId,
        nodeId: created.nodeId,
        url: trustedReviewUrl(created.url, review.repository),
        statusDue: statusEligible && !draft,
        // 指摘があるか、指摘が平文に混ざったか(形にならなかった)、長さで落ちたかもしれないレビューは、前の成功を止める。
        supersedesStatus:
          report.findings.length > 0 || report.unstructured || report.truncated,
      },
      at,
    );
    loggedWaits.delete(review.reviewId);
    deps.log(`Posted the review of ${where} (${draft ? "draft" : "sent"})`);
    // 指摘のないレビューは、書き終えたここで完了にする。行のコメントの読み戻しで回を終えても、完了にする機会が、ほかにないため。
    if (!draft) deps.cleanReviews.complete(review.workItemId);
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
    // ステータスを付ける。付けられなくても、投稿は失敗にしない。
    return settleStatuses(round);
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
