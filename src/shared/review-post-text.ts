import type { Run } from "@/shared/api-types";
import { shortSha } from "@/shared/review-report-text";

/** レビューの実行の、GitHub への投稿の状態。API の実行の `reviewPost` である。 */
export type ReviewPostView = NonNullable<Run["reviewPost"]>;

type ReviewPostRecord = NonNullable<ReviewPostView["post"]>;

/** 結果の事実の欄で、GitHub への投稿の行の名前。 */
export const REVIEW_POST_LABEL = "投稿";

/** 投稿していないレビューを、人があとから GitHub に投稿するボタンの名前。 */
export const REVIEW_POST_ASK_LABEL = "GitHub に投稿する";

/** 結果の事実の欄で、再レビューの行の名前。 */
export const REVIEW_RERUN_LABEL = "再レビュー";

/** 結果の事実の欄で、前の指摘のスレッドを解決した結果の行の名前。 */
export const REVIEW_THREADS_LABEL = "スレッド";

/** 結果の事実の欄で、エージェントが読んだ場所の行の名前。 */
export const REVIEW_READS_LABEL = "読んだ場所";

// 画面の結果のタブには「投稿」のラベルがないので、最初の文は、GitHub か投稿を名指しして、文だけで読めるようにする。
// 頼んだ投稿の文。頼んだ入口で言い分ける。
// `waiting` は、頼んで、見張りがまだ書いていないとき。`reviewOff` は、「PR のレビュー」が切れていて、見張りが流さないとき(頼みは残る)。
// `written` は、書けたときに、書けた文の後ろに添える文。
const REQUEST_SENTENCES = {
  waiting: "GitHub への投稿を受け付けました。まもなく投稿します。",
  reviewOff:
    "GitHub への投稿を受け付けました。「PR のレビュー」が無効です。有効にすると投稿します。",
  written: "依頼を受けて、あとから投稿しました。",
} as const;

const REQUEST_OVER_MCP_SENTENCES = {
  waiting: "MCP から GitHub への投稿を受け付けました。まもなく投稿します。",
  reviewOff:
    "MCP から GitHub への投稿を受け付けました。「PR のレビュー」が無効です。有効にすると投稿します。",
  written: "MCP から依頼を受けて、あとから投稿しました。",
} as const;

// 欄を持たない古いサーバーでは、`requestedEntry` は undefined で、今の文にする。
function requestSentencesOf({ requestedEntry }: ReviewPostView) {
  return requestedEntry === "mcp"
    ? REQUEST_OVER_MCP_SENTENCES
    : REQUEST_SENTENCES;
}

// 成功のコミットステータスを付けたときの文。ふつうの場合の文なので、画面の結果のタブは出さない(`reviewPostLine`)。
const STATUS_SET_SENTENCE = "コミットステータスを付けました。";

// 状態ごとの、最初の文。理由が要る状態は、理由ごとの文が決める。
const STATE_SENTENCES: Readonly<
  Record<
    Exclude<
      ReviewPostRecord["state"],
      "held" | "skipped" | "failed" | "unknown" | "waiting_pending_review"
    >,
    string
  >
> = {
  posting: "GitHub に投稿しています。",
  posted: "GitHub に投稿しました。",
  posted_draft:
    "未送信の下書きとして GitHub に投稿しました。GitHub で読んで送信してください。",
  discarded: "下書きは GitHub で破棄されました。再投稿はしません。",
};

// 「やり直す」でやり直せるときに、止まった投稿の文の次に添える行。画面では「やり直す」はボタンで、端末では操作である。「できます」と言い、読む人が行う人になる。
const RETRY_HINT = "「やり直す」でもう一度レビューできます。";

// 確かめを終えた、書けたか分からない投稿に、やり直したときの結果を足す文。やり直すことが前提の文なので、ヒントと同じ行に続ける。
const RETRY_UNKNOWN_EXPIRED_SENTENCE =
  "同じコミットにもう1つレビューが載ります。";

// やり直せば、新しいレビューが、止まった投稿を置き換える。人がやり直すしかない投稿の状態だけ、ヒントを添える。
function retryHint(post: ReviewPostRecord): string | undefined {
  switch (post.state) {
    case "discarded":
      return RETRY_HINT;
    case "skipped":
      return post.reason === "head_moved" ? RETRY_HINT : undefined;
    case "failed":
      return post.reason !== "rate_limited" && post.final
        ? RETRY_HINT
        : undefined;
    case "unknown":
      return post.reason === "unknown_expired"
        ? `${RETRY_HINT}${RETRY_UNKNOWN_EXPIRED_SENTENCE}`
        : undefined;
    default:
      return undefined;
  }
}

// 待っているときの文。待たせているのが、ファクトリーが前に書いた下書きかで、分ける。
function waitingSentence(post: ReviewPostRecord): string {
  return post.reason === "factory_draft"
    ? "GitHub への投稿を待っています。ファクトリーが前に投稿した下書きが GitHub に残っています。GitHub で送信するか破棄してください。その後に投稿します。"
    : "GitHub への投稿を待っています。GitHub にあるあなたの未送信のレビューを送信するか破棄してください。その後に投稿します。";
}

// 書けたか分からないときの文。期間を過ぎて、もう確かめないときは、そう伝える。
function unknownSentence(post: ReviewPostRecord): string {
  return post.reason === "unknown_expired"
    ? "GitHub に投稿できたか分かりません。3日を過ぎたので確認を終えました。GitHub で確認してください。"
    : "GitHub に投稿できたか分かりません。まもなく GitHub を読んで確認します。確認できなければこのまま残ります。";
}

// 止めた理由ごとの文。
const HELD_SENTENCES: Readonly<Record<string, string>> = {
  local_path:
    "GitHub への投稿を止めました。レビューに、短い名前に書き換えられないこの Mac のパスかユーザー名があります。",
  mention_found:
    "GitHub への投稿を止めました。レビューにコードの外の `@名前` が残りました。書き換えが落ち着かなかったときも止めます。",
  leak_found:
    "GitHub への投稿を止めました。レビューに秘密の値に見えるものがあります。",
  reads_outside:
    "GitHub への投稿を止めました。エージェントが作業のフォルダの外を読みました。",
  reads_unknown_form:
    "GitHub への投稿を止めました。エージェントの出力に知らない形がありました。読んだ場所を確認できないので投稿しません。",
  reads_unconfirmed:
    "GitHub への投稿を止めました。エージェントが読んだ場所を確認しきれませんでした。確認できないものは投稿しません。",
};

// 投稿しなかった理由ごとの文。
const SKIPPED_SENTENCES: Readonly<Record<string, string>> = {
  before_enabled:
    "GitHub に投稿しませんでした。このレビューが終わった後に「レビューの投稿」を有効にしたためです。",
  window_expired:
    "GitHub に投稿しませんでした。レビューが終わってから、3日を過ぎました。",
  head_moved:
    "GitHub に投稿しませんでした。依頼の後に PR の先頭がレビューしたコミットから動きました。",
  waiting_expired:
    "GitHub に投稿しませんでした。あなたの未送信のレビューを待つ間に、レビューが終わってから3日を過ぎました。",
  repository_renamed:
    "GitHub に投稿しませんでした。リポジトリの名前が記録した名前と違います。名前が変わったか、作り直されました。",
  repository_unregistered:
    "GitHub に投稿しませんでした。リポジトリがプロダクトに登録されていません。",
  pull_request_closed: "GitHub に投稿しませんでした。PR が閉じられました。",
  pull_request_merged: "GitHub に投稿しませんでした。PR がマージされました。",
  pull_request_unreadable:
    "GitHub に投稿しませんでした。GitHub が PR を返しません。",
  label_missing: "GitHub に投稿しませんでした。ラベルが PR から外されました。",
  label_not_yours:
    "GitHub に投稿しませんでした。ラベルをあなたが付けたものと確認できませんでした。",
};

// 送ったか、下書きで書いたときに、添える文。指摘を本文にまとめた理由。
const POSTED_NOTES: Readonly<Record<string, string>> = {
  body_only:
    "GitHub が指摘の場所を受け付けなかったので、指摘は本文にまとめました。",
  commit_rejected:
    "GitHub がレビューしたコミットを受け付けなかったので、指摘は本文にまとめました。",
};

// 書けなかったときの文。
function failedSentence(post: ReviewPostRecord): string {
  return post.reason === "rate_limited"
    ? "GitHub の回数の上限に達したため投稿できませんでした。時間をおいて再試行します。"
    : post.final
      ? `GitHub に拒否されたため投稿できませんでした。${post.attempts}回試して終えました。`
      : `GitHub に拒否されたため投稿できませんでした。${post.attempts}回試しました。時間をおいて数回まで再試行します。`;
}

/**
 * 投稿の状態を、画面と `afktory show` が同じ言葉で出す、文の並びにする。
 *
 * 記録がなければ、人が投稿を頼んであるか(`requested`)と、投稿が入っているか(`enabled`)で、3つの文に分ける。
 * 頼んであれば、受け付けたことと、次の回に書くことを伝える。「PR のレビュー」が切れている間は、見張りが流さないので、入れると書くことを伝える。
 * 入っていなければ、「入っていない」ことを伝える。入っているが、記録がなければ、まだ書いていないことを伝える。
 * 人が頼んだ投稿を書けたときは、あとから書いたことを添える。
 * 画面の結果のタブには「投稿」のラベルがないので、最初の文は、どれも GitHub か投稿を名指しする。
 * 止まった投稿は、やり直せる(`canRetry`)ときだけ、最初の文の次の行に、「やり直す」でやり直せることを添える。
 * やり直せない画面(完了のタスク)に、ないボタンを教えないためである。
 * 文は、状態ごとに、ファクトリーが決める。GitHub が返した文も、エージェントが書いた文も、含まない。
 * `url` は、書いたレビューへのリンク。記録に残せる URL だけを持つ(`trustedReviewUrl`)。
 *
 * @param view 実行の、投稿の状態。
 * @param canRetry 読む人が、タスクを「やり直す」で、やり直せるか。
 * @returns 文の並びと、書いたレビューへのリンク。リンクがなければ null。
 */
export function reviewPostFacts(
  view: ReviewPostView,
  canRetry: boolean,
): {
  readonly lines: readonly string[];
  readonly url: string | null;
} {
  const { post } = view;
  if (post === null) {
    const line = (() => {
      if (view.requested) {
        const sentences = requestSentencesOf(view);
        return view.reviewOn ? sentences.waiting : sentences.reviewOff;
      }
      return view.enabled
        ? "GitHub にはまだ投稿していません。まもなく投稿します。"
        : "GitHub には投稿していません。「レビューの投稿」が無効です。";
    })();
    return { lines: [line], url: null };
  }
  const first = (() => {
    switch (post.state) {
      case "held":
        return (
          HELD_SENTENCES[post.reason ?? ""] ?? "GitHub への投稿を止めました。"
        );
      case "skipped":
        return (
          SKIPPED_SENTENCES[post.reason ?? ""] ??
          "GitHub に投稿しませんでした。"
        );
      case "failed":
        return failedSentence(post);
      case "unknown":
        return unknownSentence(post);
      case "waiting_pending_review":
        return waitingSentence(post);
      case "posted_draft":
        return post.unwatched
          ? "未送信の下書きとして GitHub に投稿しました。30日を過ぎたので状態の確認を終えました。送信したか破棄したかは、ここに反映されません。"
          : STATE_SENTENCES.posted_draft;
      default:
        return STATE_SENTENCES[post.state];
    }
  })();
  const note = post.reason === null ? undefined : POSTED_NOTES[post.reason];
  const later =
    view.requested && (post.state === "posted" || post.state === "posted_draft")
      ? requestSentencesOf(view).written
      : undefined;
  const status = (() => {
    switch (post.status) {
      case "success":
        return STATUS_SET_SENTENCE;
      case "pending":
        return "コミットステータスを保留に書き換えました。同じコミットに指摘のあるレビューを投稿したためです。";
      case "pending_failed":
        return "コミットステータスを保留に書き換えられませんでした。前のレビューが付けた成功が GitHub に残っています。同じコミットに指摘のあるレビューがあります。";
      case "failed":
        return "コミットステータスは付けられませんでした。";
      case null:
        return undefined;
    }
  })();
  return {
    lines: [
      first,
      canRetry ? retryHint(post) : undefined,
      later,
      note,
      status,
    ].flatMap((line) => (line === undefined ? [] : [line])),
    // 捨てられた下書きへのリンクは、開いても何もないので、出さない。
    url: post.state === "discarded" ? null : post.url,
  };
}

/**
 * レビューの報告が、GitHub に送られているかを答える。
 *
 * 送った(`posted`)投稿のときだけ、真である。リンクの有無は問わない。
 * 未送信の下書き、書けなかった、止めた、投稿していない、記録がない投稿は、偽である。
 * 画面は、真のときだけ、結果のタブを縮める。概要も確かめていないことも、GitHub のレビューにあるためである。
 * `afktory show` は、縮めない。端末には、報告を読む場所がほかにないためである。
 *
 * @param view 実行の、投稿の状態。レビューの実行でなければ null。
 */
export function reviewIsOnGithub(view: ReviewPostView | null): boolean {
  return view?.post?.state === "posted";
}

/**
 * 結果のタブの先頭に出す、投稿の文と、リンクを決める。
 *
 * 送った投稿は、ふつうの場合なので、何も出さない。リンクも出さない。右の欄の「PR」が指す。
 * ただし、ふつうでない添え書きは出す。指摘を本文にまとめたこと、あとから書いたこと、コミットステータスの失敗である。
 * 送っていない投稿(投稿していない、頼んだ、待っている、止めた、書けなかった、下書き)は、`reviewPostFacts` の文とリンクを、そのまま出す。
 * `afktory show` は、`reviewPostFacts` で、すべての文を出す。
 *
 * @param view 実行の、投稿の状態。
 * @param canRetry 読む人が、タスクを「やり直す」で、やり直せるか(`reviewPostFacts`)。
 * @returns 文の並びと、リンク。出すものがなければ、文は空で、リンクは null。
 */
export function reviewPostLine(
  view: ReviewPostView,
  canRetry: boolean,
): {
  readonly lines: readonly string[];
  readonly url: string | null;
} {
  const facts = reviewPostFacts(view, canRetry);
  if (!reviewIsOnGithub(view)) return facts;
  return {
    lines: facts.lines.filter(
      (line) => line !== STATE_SENTENCES.posted && line !== STATUS_SET_SENTENCE,
    ),
    url: null,
  };
}

/** 画面に並べる、差分を読まなかったファイルの件数の上限。超えた分は、件数だけを伝える。 */
export const UNREAD_FILES_LISTED = 30;

/**
 * PR で変わったファイルのうち、レビューが差分を読まなかったものの、画面の文と一覧を決める。
 *
 * 数は、ファクトリーが差分を返した記録から数えたもので、エージェントの自己申告ではない。
 * 数えられなかったとき(準備で範囲を決められなかった)と、すべて読んだときは、null を返す。
 * パスは、PR を書いた人が決めた文なので、呼ぶ側は、文字として出す。
 *
 * @param view 実行の、投稿の状態。
 * @returns 文と、並べるパスと、並べなかった件数。出すものがなければ null。
 */
export function reviewUnreadFilesNote(view: ReviewPostView): {
  readonly sentence: string;
  readonly files: readonly string[];
  readonly omitted: number;
} | null {
  const unread = view.unreadFiles;
  if (unread === null || unread.length === 0) return null;
  const files = unread.slice(0, UNREAD_FILES_LISTED);
  return {
    sentence: `このレビューは、PR で変わったファイルのうち${unread.length}件の差分を読んでいません。ファクトリーが、差分を返した記録から数えました。`,
    files,
    omitted: unread.length - files.length,
  };
}

/**
 * 読んだ場所の確かめの、ふつうでない場合の文を決める。
 *
 * 外を読んだとき、知らない形があったとき、確かめが届かなかったときだけ、文を返す。
 * 作業のフォルダの中だけを読んだふつうの場合(と、確かめない実行)は、null を返す。ふつうの場合は、状況のタブの回が出す。
 * 読んだ場所のために投稿を止めた(`reads_` で始まる理由の `held`)ときも、null を返す。
 * 止めた文(`reviewPostFacts`)が、同じことをすでに言っているためである。
 * `afktory show` は、ラベルの付いた事実の表なので、`reviewReadsText` で、この場合も出す。
 *
 * @param view 実行の、投稿の状態。
 */
export function reviewReadsNote(view: ReviewPostView): string | null {
  return view.readsCheck === "confined" || heldForReads(view)
    ? null
    : reviewReadsText(view);
}

// 読んだ場所のために、投稿を止めたか。
function heldForReads(view: ReviewPostView): boolean {
  const { post } = view;
  return (
    post !== null &&
    post.state === "held" &&
    (post.reason?.startsWith("reads_") ?? false)
  );
}

/**
 * 返信が始める自動の再レビューが、上限に達したことの文を決める。
 *
 * 達した後の返信は、読まれず、再レビューも始まらない。人には、返信の後に何も起きない理由になるので、状況のタブの回が出す。
 * 上限に達していないとき、返信が再レビューを始めない投稿(行のコメントがない、数が分からない)には、null を返す。
 * 文は、`afktory show` の「再レビュー」の行と同じである。
 *
 * @param view 実行の、投稿の状態。
 * @returns 文。上限に達していなければ null。
 */
export function rereviewLimitNote(view: ReviewPostView): string | null {
  const reachable = view.lineComments !== null && view.lineComments > 0;
  return reachable && view.rereviewsLeft === 0
    ? rereviewLimitSentence(view.rereviewLimit)
    : null;
}

/**
 * エージェントが読んだ場所の確かめを、1文にする。
 *
 * 読むだけの実行だけが確かめる。コードを動かせる実行は、確かめないので、null を返す。
 * 外を読んだとき、出力に知らない形があったとき、確かめが届かなかったときは、それぞれ伝える。
 * 確かめは、読んだ後のもので、読むことを防ぐものではない。
 *
 * @param view 実行の、投稿の状態。
 * @returns 1文。確かめない実行は null。
 */
export function reviewReadsText(view: ReviewPostView): string | null {
  switch (view.readsCheck) {
    case null:
      return null;
    case "outside":
      return "作業のフォルダの外を読んだ読み出しがあります。";
    case "unknown_form":
      return "読んだ場所を確認できませんでした。エージェントの出力に知らない形がありました。";
    case "unconfirmed":
      return "読んだ場所を確認しきれませんでした。確認の記録が届いていないか、ツールの呼び出しと結果が対応しませんでした。";
    case "confined":
      return view.readCount === 0
        ? "作業のフォルダの外は読んでいません。ファイルは読まずに差分などだけで書きました。"
        : `作業のフォルダの中だけです。読み出しは${view.readCount}回でした。`;
  }
}

/**
 * 再レビューの始まり方を、画面と `afktory show` が同じ言葉で出す、文の並びにする。
 *
 * 最初のレビュー(`label`)は、再レビューではないので、null を返す。
 * ラベルの付け直しを受けた再レビューは、そのことと、前のレビューの版を伝える。
 * 渡した指摘を直す修正の後の再レビューは、そのことと、前のレビューの版を伝える。
 * 返信を受けた再レビューは、そのことと、前のレビューの版を伝える。
 * 投稿に行のコメントがあれば、自動の再レビューをあと何回行えるか(上限に達していれば、そのこと)と、返信が再レビューを始めるのは行のコメントの下だけであることを伝える。
 * 返信が再レビューを始めるのは、ファクトリーが書いた行のコメントの下の返信だけなので、行のコメントがない投稿には、回数を言わない。送った投稿に行のコメントがないときは、返信では始まらないことを伝える。
 * 行のコメントの数が分からない間(`lineComments` が null)は、返信についての文を出さない。
 * 文は、ファクトリーが決める。返信の本文も、書いた人も含まない。
 *
 * @param view 実行の、投稿の状態。
 * @returns 文の並び。再レビューでなければ null。
 */
export function rereviewFacts(view: ReviewPostView): readonly string[] | null {
  if (view.trigger === "label") return null;
  const follows =
    view.followsHeadSha === null
      ? []
      : [`前のレビューのコミットは ${shortSha(view.followsHeadSha)} です。`];
  if (view.trigger === "relabel") {
    return ["ラベルの付け直しを受けてもう一度レビューしました。", ...follows];
  }
  if (view.trigger === "fix") {
    return ["指摘を直す修正を受けてもう一度レビューしました。", ...follows];
  }
  return [
    "指摘への返信を受けて自動でもう一度レビューしました。",
    ...follows,
    ...replyRule(view),
  ];
}

// 結果が解決できなかったときの、試し直すかを言う文。
function retryText(retry: boolean): string {
  return retry ? "時間をおいて再試行します。" : "再試行は終わりました。";
}

/**
 * 再レビューが片づいたと判断した前の指摘のスレッドを、解決した結果を、画面と `afktory show` が同じ言葉で出す、文の並びにする。
 *
 * 結果(状態と理由と試し直すか)ごとに、1行にする。ふつうは、解決した件数の1行だけである。
 * 解決を試していなければ、空の並びを返す。
 * 言い方は、返信したスレッドの解決(`threadResolveLine`)に合わせる。解決できなかったときは、試し直すかを書く。
 * 試し直すかは、回数の上限と、解決を試す期間が決める(`retry`)。期間を過ぎたら、試し直しは終わりと書く。
 * 再レビューが読んでいない返信があって、解決を待っているとき(`unread_reply`)は、そのことを書く。
 * 文は、ファクトリーが決める。GitHub が返した文も、エージェントが書いた文も、含まない。
 *
 * @param view 実行の、投稿の状態。
 * @returns 文の並び。
 */
export function threadResolveLines(view: ReviewPostView): readonly string[] {
  return view.threadResolves.map(({ state, reason, retry, count }) => {
    const threads = `前の指摘のスレッド${count}件`;
    switch (state) {
      case "resolved":
        if (reason === "already_resolved")
          return `${threads}は解決済みでした。`;
        return reason === "thread_gone"
          ? `${threads}は消えていました。`
          : `前の指摘のスレッドを${count}件解決しました。`;
      case "skipped":
        return `${threads}は解決していません${reason === "pull_request_unreadable" ? "（GitHub から PR を読めなかったため）" : ""}。`;
      case "failed":
        if (reason === "rate_limited") {
          return retry
            ? `GitHub の回数の上限に達しました。${threads}の解決は、時間をおいて再試行します。`
            : `GitHub の回数の上限に達しました。${threads}の解決の再試行は終わりました。`;
        }
        if (reason === "unread_reply") {
          return `${threads}は読んでいない返信があるので解決していません。`;
        }
        return reason === "unknown_outcome"
          ? `${threads}は解決できたか分かりません。${retryText(retry)}`
          : `${threads}は GitHub が解決を受け付けませんでした。${retryText(retry)}`;
    }
  });
}

// 自動の再レビューが上限に達したときの文。
function rereviewLimitSentence(limit: number): string {
  return `自動の再レビューは上限の${limit}回に達しました。ラベルを付け直すとまた自動で始まります。`;
}

// 返信が再レビューを始める決まりの文。行のコメントがあるときだけ、回数を言う。
function replyRule(view: ReviewPostView): readonly string[] {
  if (view.lineComments === null) return [];
  if (view.lineComments > 0) {
    return [
      view.rereviewsLeft > 0
        ? `自動の再レビューはあと${view.rereviewsLeft}回までです。`
        : rereviewLimitSentence(view.rereviewLimit),
      "再レビューが始まるのはファクトリーの行のコメントへの返信だけです。",
    ];
  }
  return view.post?.state === "posted"
    ? ["この投稿には行のコメントがないので、返信では再レビューが始まりません。"]
    : [];
}
