import type { Run } from "@/shared/api-types";
import { shortSha } from "@/shared/review-report-text";

/** レビューの実行の、GitHub への投稿の状態。API の実行の `reviewPost` である。 */
export type ReviewPostView = NonNullable<Run["reviewPost"]>;

type ReviewPostRecord = NonNullable<ReviewPostView["post"]>;

/** 結果の事実の欄で、GitHub への投稿の行の名前。 */
export const REVIEW_POST_LABEL = "投稿";

/** 結果の事実の欄で、再レビューの行の名前。 */
export const REVIEW_RERUN_LABEL = "再レビュー";

/** 結果の事実の欄で、エージェントが読んだ場所の行の名前。 */
export const REVIEW_READS_LABEL = "読んだ場所";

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
  posting: "GitHub に書いています。",
  posted: "GitHub に送りました。",
  posted_draft:
    "未送信の下書きとして、GitHub に書きました。GitHub で読んで、送ってください。",
  discarded:
    "下書きとして書きましたが、GitHub で捨てられました。もう書きません。「やり直す」で、レビューをもう一度行います。",
};

// 待っているときの文。待たせているのが、ファクトリーが前に書いた下書きかで、分ける。
function waitingSentence(post: ReviewPostRecord): string {
  return post.reason === "factory_draft"
    ? "待っています。ファクトリーが前に書いた下書きが、GitHub に残っています。GitHub で送るか捨ててください。そのあとで、書きます。"
    : "待っています。GitHub にある、あなたの未送信のレビューを、送るか捨ててください。そのあとで、書きます。";
}

// 書けたか分からないときの文。期間を過ぎて、もう確かめないときは、そう伝える。
function unknownSentence(post: ReviewPostRecord): string {
  return post.reason === "unknown_expired"
    ? "書けたか分かりません。3日を過ぎたので、もう確かめません。GitHub で確かめてください。「やり直す」で、レビューをもう一度行います。同じ版に、もう1つレビューが載ります。"
    : "書けたか分かりません。次の回に、GitHub を読んで確かめます。確かめられなければ、このまま残ります。";
}

// 止めた理由ごとの文。
const HELD_SENTENCES: Readonly<Record<string, string>> = {
  url: "止めました。レビューに、外を指すリンクがあります。",
  local_path: "止めました。レビューに、この Mac のパスがあります。",
  leak_found: "止めました。レビューに、秘密の値に見えるものがあります。",
  reads_outside: "止めました。エージェントが、作業のフォルダの外を読みました。",
  reads_unknown_form:
    "止めました。エージェントの出力に、ファクトリーが知らない形がありました。読んだ場所を確かめられないので、書きません。",
  reads_unconfirmed:
    "止めました。エージェントが読んだ場所を、確かめきれませんでした。確かめられないものは、書きません。",
};

// 投稿しなかった理由ごとの文。
const SKIPPED_SENTENCES: Readonly<Record<string, string>> = {
  before_enabled:
    "投稿しませんでした。このレビューが終わった後に、「レビューの投稿」を入れたためです。",
  window_expired:
    "投稿しませんでした。レビューが終わってから、3日を過ぎました。",
  waiting_expired:
    "投稿しませんでした。あなたの未送信のレビューを待つ間に、レビューが終わってから3日を過ぎました。",
  repository_renamed:
    "投稿しませんでした。リポジトリの名前が、記録した名前と違います。名前が変わったか、作り直されました。",
  repository_unregistered:
    "投稿しませんでした。リポジトリが、プロダクトに登録されていません。",
  pull_request_closed: "投稿しませんでした。PR が閉じられました。",
  pull_request_merged: "投稿しませんでした。PR がマージされました。",
  pull_request_unreadable: "投稿しませんでした。GitHub が、PR を返しません。",
  label_missing: "投稿しませんでした。ラベルが、PR から外されました。",
  label_not_yours:
    "投稿しませんでした。ラベルを、あなたが付けたものと確かめられませんでした。",
};

// 送ったか、下書きで書いたときに、添える文。本文を外した理由と、指摘を本文にまとめた理由。
const POSTED_NOTES: Readonly<Record<string, string>> = {
  comment_workflow:
    "コメントで動くワークフローがあるため、概要と指摘は書かず、枠だけを書きました。内容は、この画面で読めます。",
  workflow_unreadable:
    "ワークフローを読めなかったため、概要と指摘は書かず、枠だけを書きました。内容は、この画面で読めます。",
  body_only:
    "GitHub が、指摘の場所を受け付けなかったので、指摘は本文にまとめました。",
  commit_rejected:
    "GitHub が、レビューした版を受け付けなかったので、指摘は本文にまとめました。",
};

// 書けなかったときの文。
function failedSentence(post: ReviewPostRecord): string {
  return post.reason === "rate_limited"
    ? "書けませんでした。GitHub の回数の上限に当たりました。間を空けて、試し直します。"
    : post.final
      ? `書けませんでした。GitHub が断りました。${post.attempts} 回試したので、もう試しません。「やり直す」で、レビューをもう一度行います。`
      : `書けませんでした。GitHub が断りました。${post.attempts} 回試しました。数回まで、間を空けて試し直します。`;
}

/**
 * 投稿の状態を、画面と `afkctl show` が同じ言葉で出す、文の並びにする。
 *
 * 記録がなければ、投稿が入っているか(`enabled`)で、2つの文に分ける。
 * 入っていなければ、「入っていない」ことを伝える。入っているが、記録がなければ、まだ書いていないことを伝える。
 * 文は、状態ごとに、ファクトリーが決める。GitHub が返した文も、エージェントが書いた文も、含まない。
 * `url` は、書いたレビューへのリンク。記録に残せる URL だけを持つ(`trustedReviewUrl`)。
 *
 * @param view 実行の、投稿の状態。
 * @returns 文の並びと、書いたレビューへのリンク。リンクがなければ null。
 */
export function reviewPostFacts(view: ReviewPostView): {
  readonly lines: readonly string[];
  readonly url: string | null;
} {
  const { post } = view;
  if (post === null) {
    return {
      lines: [
        view.enabled
          ? "まだ書いていません。次の回に、書きます。"
          : "書いていません。「レビューの投稿」が切れています。",
      ],
      url: null,
    };
  }
  const first = (() => {
    switch (post.state) {
      case "held":
        return HELD_SENTENCES[post.reason ?? ""] ?? "止めました。";
      case "skipped":
        return SKIPPED_SENTENCES[post.reason ?? ""] ?? "投稿しませんでした。";
      case "failed":
        return failedSentence(post);
      case "unknown":
        return unknownSentence(post);
      case "waiting_pending_review":
        return waitingSentence(post);
      case "posted_draft":
        return post.unwatched
          ? "未送信の下書きとして、GitHub に書きました。30日を過ぎたので、もう読み戻しません。送ったか捨てたかは、ここに反映されません。"
          : STATE_SENTENCES.posted_draft;
      default:
        return STATE_SENTENCES[post.state];
    }
  })();
  const note = post.reason === null ? undefined : POSTED_NOTES[post.reason];
  const status = (() => {
    switch (post.status) {
      case "success":
        return "コミットステータスを付けました。";
      case "pending":
        return "コミットステータスを、保留に書き換えました。同じ版に、指摘のあるレビューを書いたためです。";
      case "pending_failed":
        return "コミットステータスを、保留に書き換えられませんでした。前のレビューが付けた成功が、GitHub に残っています。同じ版に、指摘のあるレビューがあります。";
      case "failed":
        return "コミットステータスは、付けられませんでした。";
      case null:
        return undefined;
    }
  })();
  return {
    lines: [first, note, status].flatMap((line) =>
      line === undefined ? [] : [line],
    ),
    // 捨てられた下書きへのリンクは、開いても何もないので、出さない。
    url: post.state === "discarded" ? null : post.url,
  };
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
      return "読んだ場所を確かめられませんでした。エージェントの出力に、ファクトリーが知らない形がありました。";
    case "unconfirmed":
      return "読んだ場所を確かめきれませんでした。確かめが届いていないか、道具の呼び出しと結果が結べませんでした。";
    case "confined":
      return view.readCount === 0
        ? "作業のフォルダの外は読んでいません。ファイルは読まずに、差分などだけで書きました。"
        : `作業のフォルダの中だけです。読み出しは ${view.readCount} 回でした。`;
  }
}

/**
 * 再レビューの始まり方を、画面と `afkctl show` が同じ言葉で出す、文の並びにする。
 *
 * 最初のレビュー(`label`)は、再レビューではないので、null を返す。
 * ラベルの付け直しを受けた再レビューは、そのことと、前のレビューの版を伝える。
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
      : [`前のレビューの版は ${shortSha(view.followsHeadSha)} です。`];
  if (view.trigger === "relabel") {
    return ["ラベルの付け直しを受けて、もう一度レビューしました。", ...follows];
  }
  return [
    "指摘への返信を受けて、自動でもう一度レビューしました。",
    ...follows,
    ...replyRule(view),
  ];
}

// 返信が再レビューを始める決まりの文。行のコメントがあるときだけ、回数を言う。
function replyRule(view: ReviewPostView): readonly string[] {
  if (view.lineComments === null) return [];
  if (view.lineComments > 0) {
    return [
      view.rereviewsLeft > 0
        ? `自動の再レビューは、あと ${view.rereviewsLeft} 回までです。`
        : `自動の再レビューは、上限の ${view.rereviewLimit} 回に達しました。ラベルを付け直すと、また自動で始まります。`,
      "再レビューが始まるのは、ファクトリーの行のコメントへの返信だけです。",
    ];
  }
  return view.post?.state === "posted"
    ? ["この投稿には行のコメントがないので、返信では再レビューが始まりません。"]
    : [];
}
