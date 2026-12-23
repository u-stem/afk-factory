import type { Span } from "@/server/domain/text-span";
import {
  parseMarkdown,
  walkSpans,
} from "@/server/infrastructure/markdown/markdown-tree";

// 取り込みの候補。行の先頭か空白の後の `@` と、続く語。強調の記号は、`@` の前にあってもよい。
// 語の途中の `@` に当てないので、メールアドレスは候補にならない。`\ ` は、パスの中の空白である。
const CANDIDATE = /(?<!\S)[*_]*@(?:\\ |\S)+/g;

// 候補の、パスより前の部分。
const LEAD = /^[*_]*@/;

// パスの後ろに付いた、見出しの指定(`#...`)と、文の句読点と、強調の記号。
const FRAGMENT = /#.*$/;
const TRAILING_MARKS = /(?<![*_.,;:!?、。])[*_.,;:!?、。]+$/;

// 拡張子がなくても、パスと分かる始まり。
// `/` だけの始まりは入れない。`@/components/ui` のような、コードの別名と見分けられないため。
const PATH_START = /^(?:~|\.\.?)\/./;

// フォルダを含み、拡張子で終わるパス。`@sugara/api` のような、パッケージの名前には当てない。
// 名前の途中に `@` を含むものは除く。`@scope/name@next.js` のような、版の付いた名前であるため。
// `/` の直後の `@` は許す。`@node_modules/@acme/rules/CLAUDE.md` のように、フォルダの名前の始まりであるため。
const FILE_IN_FOLDER = /^[^@/]*\/(?:[^@]|(?<=\/)@)*\.[A-Za-z][A-Za-z0-9]*$/;

// フォルダのないファイルの名前。`@taro.yamada` のような人の名前に当てないよう、文書と設定の拡張子だけにする。
const DOCUMENT_FILE = /^[^@/]+\.(?:md|mdx|markdown|txt|jsonc?|ya?ml|toml)$/i;

const HTML_COMMENT = /<!--[\s\S]*?(?:-->|$)/g;

// 隠した範囲の代わりに置く文字。空白にすると、直後の `@` が、語の先頭に見えてしまう。
const HIDDEN = "`";

// 取り込みを探さない範囲。コードブロック、インラインコード、HTML のコメント。
function hiddenSpans(text: string): readonly Span[] {
  const spans: Span[] = [];
  walkSpans(parseMarkdown(text), (node, span) => {
    if (node.type === "code" || node.type === "inlineCode") spans.push(span);
    if (node.type !== "html") return;
    const html = text.slice(span.start, span.end);
    for (const comment of html.matchAll(HTML_COMMENT)) {
      const start = span.start + comment.index;
      spans.push({ start, end: start + comment[0].length });
    }
  });
  return spans;
}

function hideSpans(text: string, spans: readonly Span[]): string {
  let shown = "";
  let from = 0;
  for (const span of spans) {
    shown += text.slice(from, span.start) + HIDDEN;
    from = span.end;
  }
  return shown + text.slice(from);
}

function looksLikePath(candidate: string): boolean {
  const path = candidate
    .replace(LEAD, "")
    .replace(FRAGMENT, "")
    .replace(TRAILING_MARKS, "");
  return [PATH_START, FILE_IN_FOLDER, DOCUMENT_FILE].some((shape) =>
    shape.test(path),
  );
}

function countCandidates(text: string): number {
  return Array.from(text.matchAll(CANDIDATE)).filter((match) =>
    looksLikePath(match[0]),
  ).length;
}

/**
 * 指示の Markdown にある、別のファイルの取り込み(`@path`)を数える。
 *
 * 文の形だけで見分け、取り込む先があるかは確かめない。
 * コードブロック、インラインコード、HTML のコメントの中は数えない。
 * メールアドレス、`@名前`、拡張子のない `@組織/名前` も数えない。
 * そのため、拡張子のないファイルの取り込みは、`~/`、`./`、`../` で始まるものだけを数える。
 * フォルダのないファイル(`@AGENTS.md` など)は、文書と設定の拡張子のものだけを数える。
 *
 * @param text 指示のファイルの全文。
 * @returns 取り込みの件数。同じ先でも、書いた回数だけ数える。
 */
export function countInstructionImports(text: string): number {
  // Markdown を読む処理は、先頭の BOM を除いて位置を数える。
  const body = text.replace(/^\uFEFF/, "");
  // ほとんどの指示には取り込みがないので、候補があるときだけ Markdown として読む。
  if (countCandidates(body) === 0) return 0;
  return countCandidates(hideSpans(body, hiddenSpans(body)));
}
