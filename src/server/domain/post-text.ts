import {
  type LocalNames,
  replaceLocalFolders,
} from "@/server/domain/local-names";
import { INVISIBLE } from "@/server/domain/markdown-prose";
import { wrapMentions } from "@/server/domain/mention-wrap";

// 行の区切りとして読む文字。CRLF、CR、NEL、垂直タブ、改ページ、行と段落の区切り。
const LINE_BREAKS = /\r\n|[\r\u0085\v\f\p{Zl}\p{Zp}]/gu;

// 取り除く文字のうち、`INVISIBLE`(制御文字、書式の文字、何も描かない文字)のほかのもの。私用領域と、対にならないサロゲート。
const UNUSABLE = /[\p{Co}\p{Cs}]/gu;

// HTML のコメント。閉じていないものは、文の終わりまで。
const HTML_COMMENT = /<!--[\s\S]*?(?:-->|$)/g;

/**
 * 文から、HTML のコメント(`<!-- … -->`)を取り除く。
 *
 * コメントは、GitHub の画面に出ない。ファクトリーの印(`<!-- afk-factory-review:… -->`)は、このコメントで書く。
 * エージェントの文にコメントがあると、印を偽れる。そのため、取り除く。
 * 閉じていないコメントは、文の終わりまで取り除く。HTML は、閉じていないコメントを、文の終わりまでコメントとして読むため。
 * 取り除いた後に、残りの文字が、新しいコメントの始まりをつくることがある(`<!<!-- -->--`)。つくらなくなるまで、繰り返す。
 * コードの囲みの中のコメントも、取り除く。
 *
 * @param text 文。
 */
export function stripHtmlComments(text: string): string {
  let current = text;
  for (;;) {
    const next = current.replaceAll(HTML_COMMENT, "");
    if (next === current) return current;
    current = next;
  }
}

/**
 * エージェントが書いた文から、見えない文字と HTML のコメントを取り除き、この Mac のフォルダのパスを短い名前に書き換える。
 *
 * 1. 行の区切りを `\n` にそろえ、制御文字、見えない文字(`INVISIBLE`)、私用領域の文字を取り除く。タブは、コードの字下げに使うので、残す
 * 2. HTML のコメントを取り除く(`stripHtmlComments`)。ファクトリーの印を偽らせないため
 * 3. この Mac のフォルダのパスを、短い名前に書き換える(`replaceLocalFolders`)。ホームのフォルダは `~` になる
 * 1と2は、3の前に行う。見えない文字や、コメントで、パスを割られないため。
 * `@名前` は包まない。ファイルのパスのように、コードの範囲に入れて書く文に使う。ふつうの文には `preparePostText` を使う。
 *
 * @param text エージェントが書いた文。
 * @param names この Mac の名前。
 */
export function cleanPostText(text: string, names: LocalNames): string {
  const cleaned = text
    .replaceAll(LINE_BREAKS, "\n")
    .replaceAll(INVISIBLE, (char) =>
      char === "\n" || char === "\t" ? char : "",
    )
    .replaceAll(UNUSABLE, "");
  return replaceLocalFolders(stripHtmlComments(cleaned), names);
}

/**
 * エージェントが書いた Markdown を、GitHub に書く文にする。
 *
 * エージェントが書いた Markdown を、そのまま書く。書き換えるのは、次の2つだけである。
 * 1. 見えない文字と HTML のコメントを取り除き、この Mac のフォルダのパスを書き換える(`cleanPostText`)
 * 2. `@名前` を、コードの範囲に包む(`wrapMentions`)。利用者のアカウントが、無関係の人に通知を送らないため
 * 長さは切らない。長さの上限は、報告を作るとき(`toReviewReport`)と、答えを受け取るときに決める。
 * 書き換えた後に、この Mac の名前が残っていないかは、呼ぶ側が確かめる(`revealsLocalName`)。
 *
 * @param text エージェントが書いた Markdown。
 * @param names この Mac の名前。
 * @returns GitHub に書く Markdown。前後の空白は除く。
 */
export function preparePostText(text: string, names: LocalNames): string {
  return wrapMentions(cleanPostText(text, names)).trim();
}
