import type { RewrittenMarkdown } from "@/server/application/ports/post-text-preparer";
import {
  localFolderMatches,
  type LocalNames,
} from "@/server/domain/local-names";
import {
  commandStartEdits,
  type ProtectedRange,
} from "@/server/domain/post-command-start";
import {
  escapeTagEdits,
  htmlEdits,
  htmlHasMention,
  openElements,
} from "@/server/domain/post-markdown-html";
import {
  applyEdits,
  codeSpan,
  type Edit,
  MENTION_SHAPE,
  mentionWords,
  scanSource,
} from "@/server/domain/post-markdown-scan";
import { findOverlap, type Span } from "@/server/domain/text-span";
import {
  childrenOf,
  type MarkdownNode,
  type MarkdownRoot,
  parseMarkdown,
  walkSpans,
} from "@/server/infrastructure/markdown/markdown-tree";

// 書き換えた後の文の長さの上限。元の長さの何倍までか。包む記号と空白で、ふつうは2倍に届かない。
const MAX_GROWTH = 8;

// 書き換えを、読み直しながら繰り返す回数の上限。ふつうの文は、1回か2回で落ち着く。
const MAX_ROUNDS = 12;

// 1行の文の前に置く、短い語。行頭の `#` や `-` や囲みが、ブロックにならないようにする。
const INLINE_LEAD = "a ";

// 巻き込みを確かめる、目印の語。Markdown の記号を含まない。
const SENTINEL = "afkfactorysentinel";

// 画像を、リンクにしたときの、空の説明の代わりに書く文字。
const IMAGE_LABEL = "画像";

// 包むバッククォートの並びの長さ。コードの囲みの外の、どのバッククォートの並びとも、長さが違う、一番短い長さにする。
// コードの範囲は、同じ長さの並びと対になる。長さが違えば、ほかの並びと対にならず、包んだ範囲どうしだけが対になる。
function fenceLength(text: string, blocks: readonly Span[]): number {
  const used = new Set<number>();
  for (const match of text.matchAll(/`+/g)) {
    if (findOverlap(blocks, match.index, match.index + 1) === undefined) {
      used.add(match[0].length);
    }
  }
  let length = 1;
  while (used.has(length)) length += 1;
  return length;
}

/** 1回分の書き換えを求める関数。テストが、落ち着かない書き換えを渡して、打ち切りを確かめる。 */
type PassFunction = (
  text: string,
  names: LocalNames,
  inline: boolean,
) => readonly Edit[];

// 1回分の書き換えを求める。木を読んで、節の種類ごとに決める。
function passEdits(
  text: string,
  names: LocalNames,
  inline: boolean,
): readonly Edit[] {
  const root = parseMarkdown(text);
  const ranges: ProtectedRange[] = [];
  const blocks: Span[] = [];
  // `@` と名前の間にあって、GitHub が外すかもしれない、インラインの HTML の節。
  const between = new Set<MarkdownNode>();
  walkSpans(root, (node, span) => {
    for (const html of htmlBetweenMention(childrenOf(node))) between.add(html);
    if (node.type === "code") {
      ranges.push({ ...span, kind: "code" });
      blocks.push(span);
      return false;
    }
    if (node.type === "inlineCode") {
      ranges.push({ ...span, kind: "code" });
      return false;
    }
    if (node.type === "html") ranges.push({ ...span, kind: "html" });
    return true;
  });
  const fence = "`".repeat(fenceLength(text, blocks));
  const edits: Edit[] = [];
  const structure: Edit[] = [];
  walkSpans(root, (node, span) => {
    switch (node.type) {
      case "code":
      case "inlineCode":
        return false;
      case "html": {
        const found = htmlEdits(text, span);
        structure.push(...found.structure);
        edits.push(...found.mentions);
        if (between.has(node)) structure.push(...escapeTagEdits(text, span));
        return false;
      }
      case "text":
        if (MENTION_SHAPE.test(node.value)) {
          edits.push(...mentionEdits(text, span, fence));
        }
        if (inline) edits.push(...looseTickEdits(text, span));
        return false;
      case "link":
        return linkEdits(text, span, fence, edits);
      case "image":
      case "imageReference":
        edits.push(...imageEdits(span, node.alt));
        return false;
      default:
        return true;
    }
  });
  // HTML の構造を変える書き換え(コメント、画像のタグ、タグにならない `<`)は、先に当てる。
  // 当てると、後ろの文の読み方が変わることがある(`<?x>` の後ろが、HTML の続きから、地の文になる)。
  // 変わる前の木で、ほかの書き換えを求めると、包み直しや、コードの中への書き込みになる。
  if (structure.length > 0) return structure;
  edits.push(...commandStartEdits(text, ranges));
  for (const match of localFolderMatches(text, names)) {
    // コードの範囲は、HTML の範囲と重ならない。重なった範囲が、コードでなければ、書き換える。
    const overlap = findOverlap(ranges, match.start, match.end);
    if (overlap?.kind !== "code") {
      edits.push({
        start: match.start,
        end: match.end,
        text: match.placeholder,
      });
    }
  }
  return edits;
}

// 子の並びの中で、`@` で終わる文と、宛先の文字で始まる文の間にある、インラインの HTML の節。
// GitHub は、知らない要素を、サニタイズで外す。外すと、前後の文がつながって、`@名前` になることがある。
function htmlBetweenMention(
  children: readonly MarkdownNode[],
): readonly MarkdownNode[] {
  const found: MarkdownNode[] = [];
  let atEnd = false;
  let between: MarkdownNode[] = [];
  for (const child of children) {
    if (child.type === "html") {
      between.push(child);
      continue;
    }
    if (child.type === "text") {
      if (atEnd && /^[A-Za-z0-9_]/.test(child.value)) found.push(...between);
      atEnd = child.value.endsWith("@");
    } else {
      atEnd = false;
    }
    between = [];
  }
  return found;
}

// 地の文の、宛先を含む語を、コードの範囲に包む書き換え。
function mentionEdits(
  text: string,
  span: { start: number; end: number },
  fence: string,
): readonly Edit[] {
  return mentionWords(scanSource(text, span, "markdown")).map((word) =>
    wrapInCode(text, { start: word.from, end: word.to }, word.word, fence),
  );
}

// 1行の文の、対にならないバッククォートに、バックスラッシュを付ける書き換え。描画は変わらない。
// 1行の文は、前後の行と同じ段落に置かれる。対にならないバッククォートが、後ろの行のバッククォートと対になると、後ろの行の文が、コードの範囲から外れる。
// コードの範囲の中のバッククォートは、`code` と `inlineCode` の節の中にあるので、ここには来ない。
function looseTickEdits(text: string, span: Span): readonly Edit[] {
  return scanSource(text, span, "markdown")
    .filter((item) => item.char === "`" && item.end - item.start === 1)
    .map((item) => ({ start: item.start, end: item.start, text: "\\" }));
}

// 範囲を、コードの範囲に置き換える書き換え。
// 包んだ範囲の隣に、バッククォートがあると、並びがつながって、長さが変わる。空白で離す。
function wrapInCode(
  text: string,
  span: { start: number; end: number },
  content: string,
  fence: string,
): Edit {
  const before = text.charAt(span.start - 1) === "`" ? " " : "";
  const after = text.charAt(span.end) === "`" ? " " : "";
  return {
    ...span,
    text: `${before}${codeSpan(content, fence)}${after}`,
  };
}

// リンクの書き換え。`[説明](宛先)` は、説明の中を読む。`<…>` の自動リンクは、そのまま残す。
// URL の自動リンクで、宛先を含むものは、コードの範囲にする。リンクとして読むかが、GitHub と食い違っても、通知にならないため。
// 戻り値は、`walk` の戻り値。子に入るなら true。
function linkEdits(
  text: string,
  span: { start: number; end: number },
  fence: string,
  edits: Edit[],
): boolean {
  const first = text.charAt(span.start);
  if (first === "[") return true;
  const source = text.slice(span.start, span.end);
  if (first !== "<" && MENTION_SHAPE.test(source)) {
    edits.push(wrapInCode(text, span, source, fence));
  }
  return false;
}

// 画像を、リンクにする書き換え。始めの `!` を外す。説明が空なら、画面で見えるように、説明を足す。
// 画像は、コメントを開いた人の画面で読み込まれる。下書きでも読み込まれる。ファクトリーの画面は、画像を出さない。
function imageEdits(
  span: { start: number; end: number },
  alt: string | null | undefined,
): readonly Edit[] {
  // 画像の節の書き方は、いつも `!` で始まる。
  const edits: Edit[] = [{ start: span.start, end: span.start + 1, text: "" }];
  if (!alt) {
    edits.push({
      start: span.start + 2,
      end: span.start + 2,
      text: IMAGE_LABEL,
    });
  }
  return edits;
}

// 先頭の空行と、末尾の空白を除く。字下げは、残す。先頭の行の字下げは、コードの字下げかもしれない。
function trimEdges(text: string): string {
  return text.replace(/^(?:[ \t]*\n)+/, "").trimEnd();
}

// 書き換えを、落ち着くまで繰り返す。落ち着いたかも返す。
function rewriteUntilStable(
  text: string,
  names: LocalNames,
  pass: PassFunction,
  inline: boolean,
): { readonly text: string; readonly stable: boolean } {
  let current = text;
  const limit = text.length * MAX_GROWTH + 4096;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const next = trimEdges(applyEdits(current, pass(current, names, inline)));
    if (next === current) return { text: current, stable: true };
    current = next;
    // 落ち着かずに、書き換えのたびに増え続ける文を、途中で止める。
    if (current.length > limit) break;
  }
  return { text: current, stable: false };
}

// 文の後ろに、別の段落を足したとき、その段落が、文に巻き込まれるか。
// 閉じていないコードの囲みと、閉じていない HTML のブロックが、巻き込む。
function swallows(text: string): boolean {
  const probe = `${text}\n\n${SENTINEL}`;
  // 目印の語が、根の直下の、最後の段落になっていれば、巻き込まれていない。
  let alone = false;
  walkSpans(parseMarkdown(probe), (node, span) => {
    if (node.type === "root") return true;
    alone =
      node.type === "paragraph" &&
      span.start === probe.length - SENTINEL.length;
    return false;
  });
  return !alone;
}

// 閉じていないコードの囲みを閉じる、閉じの行の候補。囲みの文字は、バッククォートとチルダ。長さは、文の中のどの並びより長い。
function fenceClosers(text: string): readonly string[] {
  const longest = (runs: RegExpStringIterator<RegExpExecArray>): number =>
    [...runs].reduce((most, run) => Math.max(most, run[0].length), 0);
  return [
    `\n${"`".repeat(Math.max(3, longest(text.matchAll(/`+/g)) + 1))}`,
    `\n${"~".repeat(Math.max(3, longest(text.matchAll(/~+/g)) + 1))}`,
  ];
}

// HTML の節の範囲。文書の順。
function htmlSpans(root: MarkdownRoot): Span[] {
  const spans: Span[] = [];
  walkSpans(root, (node, span) => {
    if (node.type === "html") spans.push(span);
    return true;
  });
  return spans;
}

// 閉じていない囲みと、HTML の要素を閉じる。後ろに書く文を、巻き込ませないため。
// `inline` のときは、1行のまま、要素だけを閉じる。
function closeOpenBlocks(text: string, inline: boolean): string {
  let current = text;
  for (let round = 0; round < 4; round += 1) {
    let next = current;
    if (!inline && swallows(next)) {
      const closed = fenceClosers(next)
        .map((closer) => `${next}${closer}`)
        .find((candidate) => !swallows(candidate));
      next = closed ?? next;
    }
    const open = openElements(next, htmlSpans(parseMarkdown(next)));
    if (open.length > 0) {
      const closers = open
        .toReversed()
        .map((name) => `</${name}>`)
        .join("");
      next = `${next}${inline ? "" : "\n"}${closers}`;
    }
    if (next === current) break;
    current = next;
  }
  return current;
}

/**
 * Markdown を、GitHub に書いても、通知を起こさず、後ろの文を巻き込まない形に書き換える。
 *
 * 文を、GitHub と同じ規則(CommonMark と GFM)で木に読み、節の種類ごとに、元の文の位置を指して書き換える。
 * 書き換えの外の文字は、1文字も変えない。書き換えは、読み直して落ち着くまで繰り返す。
 *
 * - 地の文の `@名前` を、コードの範囲(`` `@名前` ``)に包む。`@acme/web`、`react@18` の全体を、1つの語として包む。`&#64;` や `\@` で書いた `@` も、`@` として読む
 * - HTML の節の、タグの外の `@名前` を、`<code>@名前</code>` に包む
 * - HTML のコメントを取り除く。ファクトリーの印を偽らせないため。閉じていないコメントは、節の終わりまで取り除く
 * - 画像(`![説明](宛先)`、`<img>` など)を、リンクか文字にする。画像は、コメントを開いた人の画面で読み込まれるため
 * - 行頭の、命令に読まれる語(`/approve`、`bors r+` など)の最初の1文字を、描画が変わらない書き方にする(`commandStartEdits`)
 * - この Mac のフォルダのパスを、短い名前に書き換える。コードの中は、書き換えない
 * - 閉じていないコードの囲みと、HTML の要素を閉じる
 * コード(囲みも、字下げも、バッククォートの範囲も)の中は、1文字も変えない。`suggestion` の囲みも同じである。
 *
 * @param text 書き換える Markdown。見えない文字は、呼ぶ側が、取り除いておく。
 * @param names この Mac の名前。
 * @param mode `block` は、複数の行の Markdown。`inline` は、1行の Markdown。題と箇条書きの1項目のように、行の途中に置く文。
 */
export function rewriteMarkdown(
  text: string,
  names: LocalNames,
  mode: "block" | "inline",
): RewrittenMarkdown {
  return rewriteMarkdownWith(text, names, mode, passEdits);
}

/**
 * `rewriteMarkdown` の、1回分の書き換えを差し替えられる形。落ち着かない書き換えを渡して、打ち切りを確かめるために使う。
 *
 * @param text 書き換える Markdown。
 * @param names この Mac の名前。
 * @param mode `block` か `inline`。
 * @param pass 1回分の書き換えを求める関数。
 */
export function rewriteMarkdownWith(
  text: string,
  names: LocalNames,
  mode: "block" | "inline",
  pass: PassFunction,
): RewrittenMarkdown {
  const inline = mode === "inline";
  const lead = inline ? INLINE_LEAD : "";
  let current =
    lead +
    (inline ? text.replaceAll(/\s*\n\s*/g, " ").trim() : trimEdges(text));
  let stable = true;
  for (let round = 0; round < 3; round += 1) {
    const rewritten = rewriteUntilStable(current, names, pass, inline);
    stable = rewritten.stable;
    const closed = closeOpenBlocks(rewritten.text, inline);
    if (closed === rewritten.text) {
      current = closed;
      break;
    }
    current = closed;
    stable = false;
  }
  const settled =
    stable &&
    current.startsWith(lead) &&
    (inline || !swallows(current)) &&
    !containsMention(current);
  return { text: current.slice(lead.length), settled };
}

/**
 * Markdown に、通知の宛先になりうる `@名前` が、コードの外に残っているかを答える。
 *
 * 書き換えた後の文を、もう一度読んで確かめる。GitHub の読み方は、ここで使う読み方と、細かいところで食い違うことがある。
 * 食い違っても、通知を起こさないための、最後の確かめである。
 * 確かめるのは、地の文、リンクの説明、HTML のタグの外の文字(`<code>` の中を除く)、`<…>` でない URL の自動リンクである。
 * コードの範囲と、囲みと、リンクの宛先は、見ない。
 *
 * @param markdown 確かめる Markdown。
 * @param ignoredLines 数えない行。ファクトリーが、呼びかけるために書く行。行ごと、全体が同じときだけ外す。
 */
export function containsMention(
  markdown: string,
  ignoredLines: readonly string[] = [],
): boolean {
  const text =
    ignoredLines.length === 0
      ? markdown
      : markdown
          .split("\n")
          .filter((line) => !ignoredLines.includes(line))
          .join("\n");
  let found = false;
  walkSpans(parseMarkdown(text), (node, span) => {
    if (found) return false;
    if (htmlBetweenMention(childrenOf(node)).length > 0) {
      found = true;
      return false;
    }
    switch (node.type) {
      case "code":
      case "inlineCode":
        return false;
      case "html":
        found = htmlHasMention(text, span);
        return false;
      case "text":
        found = MENTION_SHAPE.test(node.value);
        return false;
      case "link": {
        const first = text.charAt(span.start);
        if (first === "[") return true;
        found =
          first !== "<" && MENTION_SHAPE.test(text.slice(span.start, span.end));
        return false;
      }
      default:
        return true;
    }
  });
  return found;
}
