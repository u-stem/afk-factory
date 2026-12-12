/**
 * GitHub への返信の投稿の状態を、返信の下の1行にする文。画面と `afkctl` が使う。
 *
 * 状態と理由の値は、サーバーの `ReplyPostState` と `ReplyPostReason`(`src/server/domain/github-reply.ts`)である。
 * 型は、API の応答から導くので、サーバーが値を足すと、ここに文を足すまで型検査が通らない(理由は `CAUSE_TEXTS`、状態は `replyPostLine` の `switch`)。
 * 返信したスレッドを解決した結果の状態は、`threadResolveLine` の `switch` が持つ。
 */

import type { ReplyPost } from "@/shared/api-types";

/** 投稿の状態の1行。`link` は、書いたコメントを開く URL。GitHub が返した、同じリポジトリの URL だけで、なければ null。 */
export type ReplyPostLine = {
  readonly text: string;
  readonly link: string | null;
};

/** 書いたコメントを開くリンクの名前。 */
export const REPLY_POST_LINK_LABEL = "コメントを開く";

// 理由の区分。API の応答から導く。
type Reason = NonNullable<ReplyPost["reason"]>;

// 投稿できなかった理由。1行目の言い方(`WORDS`)が表すので、かっこの文は持たない。
type FailedReason = "rejected" | "rate_limited" | "unknown_outcome";

// 止めた、書かなかった理由の文。止めた文と、見つかった値は、記録に残らないので、区分の名前だけを文にする。
// 型は、投稿できなかった理由のほかのすべての理由を、鍵に持つ。サーバーが理由を足すと、ここに文を足すまで型検査が通らない。
const CAUSE_TEXTS: Record<Exclude<Reason, FailedReason>, string> = {
  // 本文を止めた理由
  local_path:
    "本文に、短い名前に書き換えられないこの Mac のパスかユーザー名があるため",
  mention_found:
    "本文にコードの外の `@名前` が残った(書き換えが落ち着かなかった)ため",
  leak_found: "本文から秘密の値らしきものが見つかったため",
  leak_scan_failed: "秘密の値の走査を終えられなかったため",
  // 書かなかった理由
  pull_request_closed: "PR が閉じられたため",
  pull_request_merged: "PR がマージされたため",
  head_changed: "PR の先頭が、ファクトリーが最後に push したコミットと違うため",
  pull_request_unreadable: "GitHub から PR を読めなかったため",
  no_thread: "返信先のスレッドが分からないため",
  no_pushed_commit: "この実行が push したコミットがないため",
  newer_push:
    "この実行の後にファクトリーが push したので、「PR は変わっていません」と言えないため",
};

// 理由の区分から、かっこ付きの文を引く。理由がなければ、何も添えない。
// 状態に合わない区分(型の上では来る)は、区分のまま出す。
function because(reason: string | null): string {
  if (reason === null) return "";
  const texts: Readonly<Record<string, string>> = CAUSE_TEXTS;
  return `（${texts[reason] ?? reason}）`;
}

// 1行目の言い方。
type Words = {
  readonly posting: string;
  readonly posted: string;
  readonly held: string;
  readonly skipped: string;
  readonly unknown: string;
  readonly rateLimited: string;
  readonly retry: string;
  readonly final: string;
};

// 中身ごとの返信の言い方。
const REPLY_WORDS: Words = {
  posting: "GitHub に返信しています",
  posted: "GitHub に返信しました",
  held: "GitHub への返信を止めました",
  skipped: "GitHub に返信していません",
  unknown: "GitHub に返信できたか分かりません。書き直しません",
  rateLimited: "GitHub の回数の上限に当たりました。間を空けて試し直します",
  retry: "GitHub が返信を受け付けませんでした。間を空けて試し直します",
  final: "GitHub が返信を受け付けませんでした。試し直しは終わりました",
};

// 失敗か中止で終わった依頼への、PR の知らせの言い方。
// 知らせには本文がないので、止める(`held`)ことはない。その言い方は持たない。
const NOTICE_WORDS: Omit<Words, "held"> = {
  posting: "GitHub に失敗の知らせを書いています",
  posted: "GitHub に失敗の知らせを書きました",
  skipped: "GitHub に失敗の知らせを書いていません",
  unknown: "GitHub に失敗の知らせを書けたか分かりません。書き直しません",
  rateLimited:
    "GitHub の回数の上限に当たりました。間を空けて失敗の知らせを試し直します",
  retry: "GitHub が失敗の知らせを受け付けませんでした。間を空けて試し直します",
  final: "GitHub が失敗の知らせを受け付けませんでした。試し直しは終わりました",
};

/**
 * 返信の投稿の状態を、1行の文にする。
 *
 * - 書いた: 「GitHub に返信しました」。書いたコメントへのリンクを添える
 * - 止めた: 止めた理由の区分を、かっこで添える。本文は画面で読める
 * - 書かなかった: 書かなかった理由を、かっこで添える
 * - 書けなかった: 確かに断られたなら、試し直すかを添える。回数の上限に当たったなら、間を空けて試し直すと添える。結果が分からなければ、書き直さないと添える
 *
 * @param post 投稿の記録。API の応答の `post`。
 * @param kind 何の投稿か。`reply` は中身への返信、`notice` は、失敗か中止で終わった依頼への、PR の知らせ。
 */
export function replyPostLine(
  post: ReplyPost,
  kind: "reply" | "notice" = "reply",
): ReplyPostLine {
  // 知らせが持たない状態(型の上では来る)は、返信の言い方で答える。
  const words: Words =
    kind === "notice" ? { ...REPLY_WORDS, ...NOTICE_WORDS } : REPLY_WORDS;
  const line = (text: string): ReplyPostLine => ({ text, link: null });
  switch (post.state) {
    case "posting":
      return line(words.posting);
    case "posted":
      return { text: words.posted, link: post.url };
    case "held":
      return line(`${words.held}${because(post.reason)}`);
    case "skipped":
      return line(`${words.skipped}${because(post.reason)}`);
    case "failed":
      if (post.reason === "unknown_outcome") return line(words.unknown);
      if (post.reason === "rate_limited") return line(words.rateLimited);
      return line(post.retry ? words.retry : words.final);
  }
}

// 解決しなかった理由のうち、返信の理由(`CAUSE_TEXTS`)にない、スレッドだけの理由の文。
const THREAD_REPLIES_CAUSE = "（ほかの人の返信があるため）";

/**
 * 返信したスレッドを解決した結果を、1行の文にする。
 *
 * - 解決した、解決済みだった、スレッドが消えていた: 済んだことを言う
 * - 解決しなかった: 解決しなかった理由を、かっこで添える
 * - 解決できなかった: 確かに断られたか、結果が分からないなら、試し直すかを添える。回数の上限に当たったなら、間を空けて試し直すと添える
 *
 * 解決は、重ねても何も変わらないので、結果が分からなくても、試し直す。
 *
 * @param post 投稿の記録。API の応答の `post`。
 * @returns 1行の文。スレッドの解決を試していなければ null。
 */
export function threadResolveLine(post: ReplyPost): string | null {
  const { thread } = post;
  if (thread === null) return null;
  switch (thread.state) {
    case "resolved":
      if (thread.reason === "already_resolved")
        return "スレッドは解決済みでした";
      return thread.reason === "thread_gone"
        ? "スレッドは消えていました"
        : "スレッドを解決しました";
    case "skipped":
      return `スレッドを解決していません${thread.reason === "thread_has_replies" ? THREAD_REPLIES_CAUSE : because(thread.reason)}`;
    case "failed": {
      if (thread.reason === "rate_limited") {
        return "GitHub の回数の上限に当たりました。間を空けてスレッドの解決を試し直します";
      }
      const lead =
        thread.reason === "unknown_outcome"
          ? "スレッドを解決できたか分かりません"
          : "GitHub がスレッドの解決を受け付けませんでした";
      return `${lead}。${thread.retry ? "間を空けて試し直します" : "試し直しは終わりました"}`;
    }
  }
}
