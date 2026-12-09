/**
 * GitHub への返信の投稿の状態を、返信の下の1行にする文。画面と `afkctl` が使う。
 *
 * 状態と理由の値は、サーバーの `ReplyPostState` と `ReplyPostReason`(`src/server/domain/github-reply.ts`)である。
 * 型は、API の応答から導くので、サーバーが値を足すと、ここに文を足すまで型検査が通らない。
 */

import type { ReplyPost } from "@/shared/api-types";

/** 投稿の状態の1行。`link` は、書いたコメントを開く URL。GitHub が返した、同じリポジトリの URL だけで、なければ null。 */
export type ReplyPostLine = {
  readonly text: string;
  readonly link: string | null;
};

/** 書いたコメントを開くリンクの名前。 */
export const REPLY_POST_LINK_LABEL = "コメントを開く";

// 本文を止めた理由。止めた文と、見つかった値は、記録に残らないので、区分の名前だけを文にする。
const HELD_TEXTS: Record<string, string> = {
  url: "本文に、このリポジトリの外を指す URL があるため",
  local_path: "本文に、この Mac のパスかユーザー名があるため",
  copied_text: "本文が、画面で打った依頼の文を写しているため",
  leak_found: "本文から、秘密の値らしきものが見つかったため",
  leak_scan_failed: "秘密の値の走査を終えられなかったため",
};

// 本文を外して、枠だけを書いた理由。
const FRAME_ONLY_TEXTS: Record<string, string> = {
  comment_workflow: "コメントで動くワークフローがあるため",
  workflow_unreadable: "ワークフローを読めなかったため",
};

// 書かなかった理由。
const SKIPPED_TEXTS: Record<string, string> = {
  pull_request_closed: "PR が閉じられたため",
  head_changed: "PR の先頭が、ファクトリーが最後に push したコミットと違うため",
  pull_request_unreadable: "GitHub から PR を読めなかったため",
  no_thread: "返信先のスレッドが分からないため",
  no_pushed_commit: "この実行が push したコミットがないため",
  newer_push:
    "この実行の後に、ファクトリーが push したので、「PR は変わっていません」と言えないため",
};

// 理由の区分から、かっこ付きの文を引く。理由がなければ、何も添えない。
// その状態の表にない区分は、区分のまま出す。
function because(texts: Record<string, string>, reason: string | null): string {
  return reason === null ? "" : `（${texts[reason] ?? reason}）`;
}

// 1行目の言い方。返信は中身ごとの返信、知らせは失敗か中止の知らせ。
const WORDS = {
  reply: {
    posting: "GitHub に返信しています",
    posted: "GitHub に返信しました",
    frameOnly: "GitHub には枠だけ返信しました",
    held: "GitHub への返信を止めました",
    skipped: "GitHub に返信していません",
    unknown: "GitHub に返信できたか分かりません。書き直しません",
    rateLimited: "GitHub の回数の上限に当たりました。間を空けて、試し直します",
    retry: "GitHub が返信を受け付けませんでした。間を空けて、試し直します",
    final: "GitHub が返信を受け付けませんでした。試し直しは終わりました",
  },
  notice: {
    posting: "GitHub に、失敗の知らせを書いています",
    posted: "GitHub に、失敗の知らせを書きました",
    frameOnly: "GitHub には、失敗の知らせを枠だけ書きました",
    held: "GitHub への失敗の知らせを止めました",
    skipped: "GitHub に、失敗の知らせを書いていません",
    unknown: "GitHub に、失敗の知らせを書けたか分かりません。書き直しません",
    rateLimited:
      "GitHub の回数の上限に当たりました。間を空けて、失敗の知らせを試し直します",
    retry:
      "GitHub が失敗の知らせを受け付けませんでした。間を空けて、試し直します",
    final:
      "GitHub が失敗の知らせを受け付けませんでした。試し直しは終わりました",
  },
} as const;

/**
 * 返信の投稿の状態を、1行の文にする。
 *
 * - 書いた: 「GitHub に返信しました」。書いたコメントへのリンクを添える
 * - 枠だけを書いた: 本文を外した理由を、かっこで添える。リンクを添える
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
  const words = WORDS[kind];
  const line = (text: string): ReplyPostLine => ({ text, link: null });
  switch (post.state) {
    case "posting":
      return line(words.posting);
    case "posted":
      return { text: words.posted, link: post.url };
    case "posted_frame_only":
      return {
        text: `${words.frameOnly}${because(FRAME_ONLY_TEXTS, post.reason)}`,
        link: post.url,
      };
    case "held":
      return line(`${words.held}${because(HELD_TEXTS, post.reason)}`);
    case "skipped":
      return line(`${words.skipped}${because(SKIPPED_TEXTS, post.reason)}`);
    case "failed":
      if (post.reason === "unknown_outcome") return line(words.unknown);
      if (post.reason === "rate_limited") return line(words.rateLimited);
      return line(post.retry ? words.retry : words.final);
  }
}
