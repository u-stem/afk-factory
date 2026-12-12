import type { Edit } from "@/server/domain/post-markdown-scan";
import { findOverlap, type Span } from "@/server/domain/text-span";

/** 元の文の中の、コードか HTML の範囲。 */
export type ProtectedRange = Span & { readonly kind: "code" | "html" };

// 行頭の飾り。字下げ、引用の `>`、箇条書きの印(`-`、`*`、`+`、`1.`、`1)`)、タスクの印(`[ ]`)。
// 呼び出しに使う語は、この後ろから始まる。
const LINE_PREFIX =
  /(?:[ \t]|>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])|\[[ xX]\](?=[ \t]))*/y;

// 行頭に書くと、コメントを受け取る自動化が、命令として読む語。
// - スラッシュの命令: `/` に、ASCII の英数字、`-`、`_` が続き、空白か行末で終わる。`/api/x` や `/Users/…` のようなパスは、命令ではない
// - 合流を頼む bot の語: `bors r+`、`bors try` など
// - テストの許可を頼む語: `ok to test`
// ファクトリーのコメントは、あなたのアカウントで書かれるので、自動化は、あなたの命令として受け取る。
// `@` で呼ぶ bot は、`@名前` を包むので、ここには含めない。
// 語を足すときは、ここだけを直す。`docs/guide/safety.md` の「GitHub への投稿について」の語も同じにする。
const COMMAND_START =
  /\/[A-Za-z0-9_-]+(?=[ \t\n]|$)|(?:bors|ok to test)(?=[ \t\n]|$)/iy;

// 文字を、数値の文字参照にする。描画した後の文字は、変わらない。
function numericReference(char: string): string {
  return `&#${char.charCodeAt(0)};`;
}

/**
 * 行頭に、命令に読まれる語がある行を見つけて、その語の最初の1文字を書き換える書き換えを求める。
 *
 * 行頭は、字下げ、引用の記号、箇条書きの印の後ろである。
 * コードの中の行は、変えない。HTML の中の行は、数値の文字参照にする(HTML の中では、`\` の書き方が使えないため)。
 * 地の文の行は、スラッシュなら `\/` に、文字なら数値の文字参照にする。どちらも、描画した後の文字は、変わらない。
 *
 * @param text 元の文の全体。
 * @param ranges コードと HTML の範囲。始まりの順に並べる。重ならない。
 */
export function commandStartEdits(
  text: string,
  ranges: readonly ProtectedRange[],
): readonly Edit[] {
  const edits: Edit[] = [];
  let at = 0;
  for (;;) {
    const newline = text.indexOf("\n", at);
    LINE_PREFIX.lastIndex = at;
    LINE_PREFIX.test(text);
    const start = LINE_PREFIX.lastIndex;
    COMMAND_START.lastIndex = start;
    if (COMMAND_START.test(text)) {
      const range = findOverlap(ranges, start, start + 1);
      const char = text.charAt(start);
      if (range === undefined && char === "/") {
        edits.push({ start, end: start, text: "\\" });
      } else if (range?.kind !== "code") {
        edits.push({
          start,
          end: start + 1,
          text: numericReference(char),
        });
      }
    }
    if (newline === -1) return edits;
    at = newline + 1;
  }
}
