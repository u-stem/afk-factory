/**
 * 文書の行が、長すぎないか、2文以上を含まないかを調べる。
 *
 * 決まりの本文は CLAUDE.md の「文書」にある。ここはその機械の検査である。
 * 読む文書と失敗の見せ方は `line-length.medium.test.ts` にある。
 */

import { withoutFences } from "./references";

// 1行の長さの上限(Unicode のコードポイント数)。値は CLAUDE.md の「文書」と揃える。
export const MAX_LINE_LENGTH = 80;

// 1行に置いてよい、文の数。値は CLAUDE.md の「文書」と揃える。
export const MAX_SENTENCES_PER_LINE = 1;

// リストの印(`- `、`* `、`+ `、`1. `、`1) `)。行頭の字下げごと取り除く。
const LIST_MARKER = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/;

// 行の全体が、1つのリンク、画像(Markdown と `<img>`)、URL、インラインコードである行。行の中では分けられない。
const UNSPLITTABLE =
  /^(?:!?\[[^\]]*\]\([^)]*\)|<?[A-Za-z][A-Za-z0-9+.-]*:\/\/\S+>?|`[^`]+`|<img\s[^>]*>)$/;

// Markdown のリンクと画像。長さには、表示の文字だけを数える。
const LINK = /!?\[([^\]]*)\]\([^)]*\)/g;

// バッククォートで囲んだ文字列。引用された文字列とみなし、文の数には数えない。
const INLINE_CODE = /(`+)[^`]+?\1/g;

// 内側に鉤括弧を含まない、鉤括弧で囲んだ文字列。画面の文言の引用とみなし、文の数には数えない。
const QUOTE = /「[^「」]*」/g;

// 文の中身とみなす文字。空白と、文の後ろに付く閉じ括弧だけの並びは、文に数えない。
const SENTENCE_BODY = /[^\s）)」』】]/;

/** 決まりに合わない行。 */
export type LineViolation = {
  /** 文書の中の行番号。1 から数える。 */
  readonly line: number;
  /** 字下げとリストの印を除き、リンクを表示の文字にした行の、コードポイント数。 */
  readonly length: number;
  /** 引用の中を除き、「。」で区切って数えた文の数。「。」で終わらない文も数える。 */
  readonly sentences: number;
};

// 鉤括弧の引用を、入れ子の内側から順に消す。
function withoutQuotes(text: string): string {
  const next = text.replace(QUOTE, "");
  return next === text ? text : withoutQuotes(next);
}

// HTML のコメントと、1行の中のインラインコード。コメントの始まりを探すとき、コードの中の `<!--` を拾わないために、一緒に探す。
const COMMENT_OR_CODE = /<!--[\s\S]*?-->|(`+)[^`\n]+?\1/g;

// HTML のコメントを、改行だけを残して消す。複数行にまたがるものも消す。
// インラインコードの中の `<!--` は、コメントの始まりとみなさない。
function withoutHtmlComments(markdown: string): string {
  return markdown.replace(COMMENT_OR_CODE, (match) =>
    match.startsWith("<!--") ? match.replace(/[^\n]/g, "") : match,
  );
}

/**
 * 文書の中で、1行が長すぎる行と、2文以上を含む行を、文書の順に返す。
 *
 * 検査しない行は、コードブロックの中、表の行、HTML のコメント、リンクか URL か画像かインラインコードだけの行である。
 * 見出しは検査する。
 *
 * @param markdown 文書の本文。
 * @returns 上限を超えた行。長さと文の数の両方を添える。
 */
export function lineViolations(markdown: string): LineViolation[] {
  return withoutHtmlComments(withoutFences(markdown))
    .split("\n")
    .flatMap((raw, index) => {
      const trimmed = raw.trim();
      if (trimmed === "" || trimmed.startsWith("|")) return [];
      const text = raw.replace(LIST_MARKER, "").trim();
      if (UNSPLITTABLE.test(text)) return [];
      const length = Array.from(text.replace(LINK, "$1")).length;
      const sentences = withoutQuotes(text.replace(INLINE_CODE, ""))
        .split("。")
        .filter((part) => SENTENCE_BODY.test(part)).length;
      return length > MAX_LINE_LENGTH || sentences > MAX_SENTENCES_PER_LINE
        ? [{ line: index + 1, length, sentences }]
        : [];
    });
}
