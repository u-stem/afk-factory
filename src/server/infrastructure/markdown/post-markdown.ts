import type { RewrittenMarkdown } from "@/server/application/ports/post-text-preparer";
import {
  localFolderMatches,
  type LocalNames,
} from "@/server/domain/local-names";
import { commandStartEdits } from "@/server/domain/post-command-start";
import {
  applyEdits,
  codeSpan,
  type Edit,
  MENTION_SHAPE,
  mentionWords,
  type ScannedChar,
  scanSource,
} from "@/server/domain/post-markdown-scan";
import { FINDING_LABELS } from "@/server/domain/pull-request-review";
import { findOverlap, type Span } from "@/server/domain/text-span";
import {
  type NodeContext,
  parseMarkdown,
  walkContext,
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

// 画像を、リンクの説明に置き換えるとき、説明が空なら代わりに書く文字。
const IMAGE_LABEL = "画像";

// ファクトリーが書く、角括弧の印の、ラベル。指摘の見出しの印(`**[MUST]**`)と、確かめていないことの囲みの印(`> [!IMPORTANT]`)である。
// 同じラベルの定義があると、印がリンクになり、囲みは、ただの引用になる。ラベルは小文字で持つ。定義の識別子が、小文字に直されるため。
const FRAME_LABELS: ReadonlySet<string> = new Set([
  ...FINDING_LABELS,
  "!important",
]);

// タグの始まりに読まれる `<`。後ろに、英字、`/`、`!`、`?` が続く。
const TAG_START = /<(?=[A-Za-z/!?])/g;

// 1行の文の先頭に書くと、ブロックになる記号。直前に、別の語を置かないので、ここで書き換える。
// 見出し、引用、箇条書き、区切り線、囲み、番号つきの一覧(`1.`、`1)`)、リンクの定義(`[x]:`)。
const BLOCK_START =
  /^(?:#{1,6}(?=\s|$)|>|[-+*](?=\s|$)|-{2,}|\*{3,}|_{3,}|~{3,}|\[(?=[^\]]*\]:)|\d{1,9}(?=[.)](?:\s|$)))/;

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

/** 1回分の書き換えを求める関数。テストが、落ち着かない書き換えや、例外を渡して、打ち切りを確かめる。 */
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
  // コードの範囲。囲み(字下げも)とバッククォートの範囲。文書の順に並び、重ならない。
  const code: Span[] = [];
  // 囲みだけ。包むバッククォートの長さを決めるために使う。
  const blocks: Span[] = [];
  // 書き換えない範囲。`suggestion` の囲み。GitHub は、中の文字をそのまま、直す提案として使う。
  const kept: Span[] = [];
  // バッククォートの範囲の、始まりの位置。
  const inlineStarts: number[] = [];
  walkSpans(root, (node, span) => {
    if (node.type === "code") {
      code.push(span);
      blocks.push(span);
      if (node.lang === "suggestion") kept.push(span);
      return false;
    }
    if (node.type === "inlineCode") {
      code.push(span);
      inlineStarts.push(span.start);
      return false;
    }
    return true;
  });
  const fence = "`".repeat(fenceLength(text, blocks));
  const edits: Edit[] = [];
  walkContext(root, (node, span, context) => {
    switch (node.type) {
      case "code":
      case "inlineCode":
        return false;
      case "html":
        // HTML は、タグにしない。`<` を `&lt;` にして、文字として見せる。
        edits.push(...tagEdits(text, span));
        return false;
      case "text":
        edits.push(
          ...textEdits(text, node.value, span, context, inline, fence),
        );
        return false;
      case "link":
        return linkEdits(text, span, fence, edits);
      case "image":
      case "imageReference":
        edits.push(...imageEdits(span, node.alt, context.inLink));
        return false;
      case "definition":
        if (FRAME_LABELS.has(node.identifier)) {
          edits.push(...frameLabelEdits(text, span));
        }
        return false;
      default:
        return true;
    }
  });
  edits.push(...urlGlueEdits(text, inlineStarts));
  edits.push(...commandStartEdits(text, code));
  // パスと名前を、ほかの書き換えより先に当てる。`@` の語を包む書き換えなどが、名前の途中で切ると、残りが名前として読めなくなるため。
  // 重なった書き換えは、次の回で当たる。
  const local = localFolderMatches(text, names).filter(
    ({ start, end }) => findOverlap(kept, start, end) === undefined,
  );
  return [
    ...edits.filter(
      ({ start, end }) => findOverlap(local, start, end) === undefined,
    ),
    ...local.map(({ start, end, placeholder }) => ({
      start,
      end,
      text: placeholder,
    })),
  ];
}

// バッククォートの範囲の前に、空白を足す書き換え。
// URL のようにみえる語の末尾に、バッククォートが続くと、GitHub は、その範囲を、コードの範囲として開かない。
// 開かないと、中の `@名前` が、地の文になる。ここの読み方は、開くものとして読むので、食い違う。
// URL のようにみえる語は、空白で区切った並びのうち、`://` を含むものである。
// `www.` で始まる語は、ここの読み方が、バッククォートまで含めて、1つの自動リンクとして読む。ここには来ない。
function urlGlueEdits(
  text: string,
  starts: readonly number[],
): readonly Edit[] {
  if (starts.length === 0) return [];
  // 空白で区切った並びを、始まりの順に求める。範囲ごとに、後ろへ戻って探すと、長い並びで遅くなる。
  const runs = [...text.matchAll(/\S+/g)].map((run) => ({
    start: run.index,
    end: run.index + run[0].length,
    // `://` の末尾の位置。なければ -1。
    scheme:
      run[0].indexOf("://") === -1 ? -1 : run.index + run[0].indexOf("://") + 3,
  }));
  const edits: Edit[] = [];
  let at = 0;
  for (const start of starts) {
    // 直前の文字が、空白でないときだけ。直前の文字を含む並びを探す(位置は、前から後ろの順)。
    let run = runs[at];
    while (run !== undefined && run.end < start) {
      at += 1;
      run = runs[at];
    }
    if (run === undefined || run.start >= start) continue;
    // 直前の文字が、ASCII でなければ、GitHub も、範囲を開く。
    if (text.charCodeAt(start - 1) > 127) continue;
    if (run.scheme !== -1 && run.scheme <= start) {
      edits.push({ start, end: start, text: " " });
    }
  }
  return edits;
}

/**
 * HTML のタグを、文字として見せる形にする。タグの始まりの `<` を、`&lt;` にする。
 *
 * @param html HTML の節の文。すべて、生の文字として読む。
 */
export function tagsAsText(html: string): string {
  return html.replaceAll(TAG_START, "&lt;");
}

// HTML の節の中の、タグの始まりの `<` を、`&lt;` にする書き換え。節の中は、すべて生の文字として読む。
function tagEdits(text: string, span: Span): readonly Edit[] {
  return [...text.slice(span.start, span.end).matchAll(TAG_START)].map(
    (match) => ({
      start: span.start + match.index,
      end: span.start + match.index + 1,
      text: "&lt;",
    }),
  );
}

// 地の文の書き換え。宛先を含む語を包む、タグの始まりの `<` と、画像の始まりの `!` を書き換える。
// 1行の文と、表のセルは、対にならないバッククォートにも、バックスラッシュを付ける。
function textEdits(
  text: string,
  value: string,
  span: Span,
  context: NodeContext,
  inline: boolean,
  fence: string,
): readonly Edit[] {
  const scanned = scanSource(text, span);
  const edits: Edit[] = [];
  // リンクの説明の中の `@名前` は、GitHub が宛先として読まない。包むと、定義が別の文にある参照が、リンクにならなくなる。
  if (!context.inLink && MENTION_SHAPE.test(value)) {
    edits.push(...mentionEdits(text, scanned, fence));
  }
  if (inline || context.inTable) edits.push(...looseTickEdits(scanned));
  for (const item of scanned) {
    // 元の文で、1文字で書かれた文字だけ。`\<` と `&lt;` は、すでに文字である。
    if (item.end - item.start !== 1) continue;
    const next = text.charAt(item.end);
    if (item.char === "<" && /[A-Za-z/!?]/.test(next)) {
      edits.push({ start: item.start, end: item.end, text: "&lt;" });
    }
    // 別の文にあるリンクの定義が、`![x]` を画像にしないように、`!` を文字にする。
    if (item.char === "!" && next === "[") {
      edits.push({ start: item.start, end: item.start, text: "\\" });
    }
  }
  return edits;
}

// 地の文の、宛先を含む語を、コードの範囲に包む書き換え。
function mentionEdits(
  text: string,
  scanned: readonly ScannedChar[],
  fence: string,
): readonly Edit[] {
  return mentionWords(scanned).map((word) =>
    wrapInCode(text, { start: word.from, end: word.to }, word.word, fence),
  );
}

// 対にならないバッククォートに、バックスラッシュを付ける書き換え。描画は変わらない。
// 1行の文は、前後の行と同じ段落に置かれる。表のセルは、GitHub が、行を `|` で分けてから読む。
// どちらも、対にならないバッククォートが、別の場所のバッククォートと対になると、その間の文が、コードの範囲から外れる。
// コードの範囲の中のバッククォートは、`code` と `inlineCode` の節の中にあるので、ここには来ない。
function looseTickEdits(scanned: readonly ScannedChar[]): readonly Edit[] {
  return scanned
    .filter((item) => item.char === "`" && item.end - item.start === 1)
    .map((item) => ({ start: item.start, end: item.start, text: "\\" }));
}

// 範囲を、コードの範囲に置き換える書き換え。
// 包んだ範囲の隣に、バッククォートがあると、並びがつながって、長さが変わる。空白で離す。
function wrapInCode(
  text: string,
  span: Span,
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

// リンクの書き換え。`[説明](宛先)` は、説明の中を読む。
// `<…>` の自動リンクは、`<` を `&lt;` にして、文字にする。URL は、GitHub が、文字から自動でリンクにする。
// URL の自動リンクで、宛先を含むものは、コードの範囲にする。リンクとして読むかが、GitHub と食い違っても、通知にならないため。
// 戻り値は、子に入るなら true。
function linkEdits(
  text: string,
  span: Span,
  fence: string,
  edits: Edit[],
): boolean {
  const first = text.charAt(span.start);
  if (first === "[") return true;
  if (first === "<") {
    edits.push({ start: span.start, end: span.start + 1, text: "&lt;" });
    return false;
  }
  const source = text.slice(span.start, span.end);
  if (MENTION_SHAPE.test(source)) {
    edits.push(wrapInCode(text, span, source, fence));
  }
  return false;
}

// 画像の書き換え。画像は、コメントを開いた人の画面で読み込まれる。下書きでも読み込まれる。
// リンクの中の画像は、説明の文字に置き換える(リンクの中に、リンクは置けないので、`!` を外すと、リンクの形が崩れる)。
// それ以外は、始めの `!` を外して、リンクにする。説明が空なら、画面で見えるように、説明を足す。
function imageEdits(
  span: Span,
  alt: string | null | undefined,
  inLink: boolean,
): readonly Edit[] {
  if (inLink) {
    const label = alt ? alt.replaceAll(/\s+/g, " ").trim() : "";
    return [
      {
        ...span,
        text:
          label === ""
            ? IMAGE_LABEL
            : label.replaceAll(/[!-/:-@[-`{-~]/g, "\\$&"),
      },
    ];
  }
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

// 角括弧の印(`FRAME_LABELS`)と同じラベルの定義の、`[` に、バックスラッシュを付ける書き換え。
// 定義があると、印が、定義した宛先へのリンクになる。定義を文字にすると、リンクにならない。
function frameLabelEdits(text: string, span: Span): readonly Edit[] {
  // 節の始まりは、字下げの手前のことがある。ラベルを開く `[` を探す。定義は、いつも `[` で始まる。
  const at = text.indexOf("[", span.start);
  return [{ start: at, end: at, text: "\\" }];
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
// 閉じていないコードの囲みが、巻き込む。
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

// 閉じていないコードの囲みを閉じる。後ろに書く文を、巻き込ませないため。
// 巻き込むかは、閉じる前の読み方で決まる。閉じられなければ、巻き込んだままである。
function closeOpenFence(text: string): {
  readonly text: string;
  readonly swallowed: boolean;
} {
  if (!swallows(text)) return { text, swallowed: false };
  const closed = fenceClosers(text)
    .map((closer) => `${text}${closer}`)
    .find((candidate) => !swallows(candidate));
  return { text: closed ?? text, swallowed: closed === undefined };
}

// 1行の文を、行頭に書いても、ブロックにならない形にする。
// 行頭の、命令に読まれる語と、ブロックの記号を、描画が変わらない書き方にする。
// 書き換えの繰り返しは、文の前に短い語を足して読むので、ここで先に書き換える。
function neutraliseLineStart(line: string): string {
  const commanded = applyEdits(line, commandStartEdits(line, []));
  const block = BLOCK_START.exec(commanded);
  if (block === null) return commanded;
  // 番号は、数字の後ろの `.` か `)` に付ける。ほかは、記号の前に付ける。
  const at = /^\d/.test(block[0]) ? block[0].length : 0;
  return `${commanded.slice(0, at)}\\${commanded.slice(at)}`;
}

/**
 * Markdown を、GitHub に書いても、通知を起こさず、後ろの文を巻き込まない形に書き換える。
 *
 * 文を、GitHub と同じ規則(CommonMark と GFM)で木に読み、節の種類ごとに、元の文の位置を指して書き換える。
 * 書き換えの外の文字は、1文字も変えない。書き換えは、読み直して落ち着くまで繰り返す。
 *
 * - HTML(`<details>`、`<img>`、`<!-- … -->`、`<https://…>` など)を、タグにしない。タグの始まりの `<` を `&lt;` にして、文字として見せる
 * - 地の文の `@名前` を、コードの範囲(`` `@名前` ``)に包む。`@acme/web`、`react@18` の全体を、1つの語として包む。`&#64;` や `\@` で書いた `@` も、`@` として読む。リンクの説明の中は、包まない
 * - 画像(`![説明](宛先)`)を、リンクにする。リンクの中の画像は、説明の文字にする。画像は、コメントを開いた人の画面で読み込まれるため
 * - 行頭の、命令に読まれる語(`/approve`、`bors r+` など)の最初の1文字を、描画が変わらない書き方にする(`commandStartEdits`)
 * - この Mac のフォルダのパスと、本名とコンピューターの名前を、短い名前に書き換える。コードの中も書き換える。`suggestion` の囲みの中だけは、書き換えない
 * - 指摘の見出しの印(`[MUST]` など)と、囲みの印(`[!IMPORTANT]`)と同じラベルのリンクの定義を、文字にする
 * - 閉じていないコードの囲みを閉じる
 * コードの中は、この Mac のパスと名前を除いて、1文字も変えない。
 *
 * この規則は、地の文に現れる宛先(パッケージの名前、人の名前)が、通知を起こすのを防ぐためにある。
 * ファクトリーの読み方と、GitHub の描画の食い違いを突いた文に対しては、何も保証しない。
 *
 * @param text 書き換える Markdown。見えない文字は、呼ぶ側が、取り除いておく。
 * @param names この Mac の名前。
 * @param mode `block` は、複数の行の Markdown。`inline` は、1行の Markdown。題と箇条書きの1項目のように、行の途中に置く文。
 * @param before 書き換えの前に、文に1度だけ掛ける関数。例外を投げたら、読めなかった文として返す。
 */
export function rewriteMarkdown(
  text: string,
  names: LocalNames,
  mode: "block" | "inline",
  before: (text: string) => string,
): RewrittenMarkdown {
  return rewriteMarkdownWith(text, names, mode, passEdits, before);
}

/**
 * `rewriteMarkdown` の、1回分の書き換えを差し替えられる形。落ち着かない書き換えや、例外を渡して、打ち切りを確かめるために使う。
 *
 * 読む処理が例外を投げたときは、落ち着かなかった文として返す。文は空にする。
 *
 * @param text 書き換える Markdown。
 * @param names この Mac の名前。
 * @param mode `block` か `inline`。
 * @param pass 1回分の書き換えを求める関数。
 * @param before 書き換えの前に、文に1度だけ掛ける関数。省くと、何もしない。
 */
export function rewriteMarkdownWith(
  text: string,
  names: LocalNames,
  mode: "block" | "inline",
  pass: PassFunction,
  before: (text: string) => string = (whole) => whole,
): RewrittenMarkdown {
  try {
    return rewriteSettled(before(text), names, mode, pass);
  } catch {
    // 読めなかった文は、何も書き換えずに通すより、空にして、投稿を止める側に任せる。
    return { text: "", settled: false };
  }
}

function rewriteSettled(
  text: string,
  names: LocalNames,
  mode: "block" | "inline",
  pass: PassFunction,
): RewrittenMarkdown {
  const inline = mode === "inline";
  const lead = inline ? INLINE_LEAD : "";
  let current = inline
    ? lead + neutraliseLineStart(text.replaceAll(/\s*\n\s*/g, " ").trim())
    : trimEdges(text);
  let stable = true;
  let swallowed = false;
  for (let round = 0; round < 3; round += 1) {
    const rewritten = rewriteUntilStable(current, names, pass, inline);
    stable = rewritten.stable;
    const closed = inline
      ? { text: rewritten.text, swallowed: false }
      : closeOpenFence(rewritten.text);
    swallowed = closed.swallowed;
    if (closed.text === rewritten.text) {
      current = closed.text;
      break;
    }
    current = closed.text;
    stable = false;
  }
  const settled =
    stable &&
    current.startsWith(lead) &&
    !swallowed &&
    !containsMention(current);
  return { text: current.slice(lead.length), settled };
}

/**
 * Markdown に、通知の宛先になりうる `@名前` が、コードの外に残っているかを答える。
 *
 * 書き換えた後の文を、もう一度読んで確かめる。書き換えが落ち着いた文は、ここで、宛先がないと答える。
 * 確かめるのは、地の文と、`<…>` でない URL の自動リンクである。
 * コードの範囲と、リンクの説明と、リンクの宛先は、見ない。
 *
 * @param text 確かめる Markdown。
 */
export function containsMention(text: string): boolean {
  let found = false;
  walkContext(parseMarkdown(text), (node, span, context) => {
    if (found) return false;
    switch (node.type) {
      case "code":
      case "inlineCode":
        return false;
      case "text":
        found = !context.inLink && MENTION_SHAPE.test(node.value);
        return false;
      case "link": {
        if (text.charAt(span.start) === "[") return true;
        found = MENTION_SHAPE.test(text.slice(span.start, span.end));
        return false;
      }
      default:
        return true;
    }
  });
  return found;
}
