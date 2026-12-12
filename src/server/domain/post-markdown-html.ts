import {
  decodedText,
  type Edit,
  mentionWords,
  scanSource,
} from "@/server/domain/post-markdown-scan";

/** HTML の断片を分けた1つ。`end` は、範囲の後ろ。 */
export type HtmlToken = {
  /**
   * - `text`: タグでも、コメントでもない文字
   * - `comment`: `<!-- … -->`。閉じていなければ、断片の終わりまで
   * - `tag`: `>` で閉じたタグ
   * - `lt`: タグにならない `<`。閉じる `>` がないタグ、`<?…>`、`<!…>` の宣言、`<![CDATA[…]]>`
   */
  readonly kind: "text" | "comment" | "tag" | "lt";
  readonly start: number;
  readonly end: number;
};

// タグの始まり。`<名前` か `</名前`。
const TAG_START = /<\/?[A-Za-z]/y;

/**
 * HTML の断片を、文字、コメント、タグ、タグにならない `<` に分ける。
 *
 * タグは、`<` から、次の `>` までである。属性の引用符は読まない。実際の HTML は、引用符の中の `>` を、タグの終わりにしない。
 * このため、ここでのタグは、実際より短いことがある。短いタグの残りは「文字」になり、包みすぎる側に外れる。
 *
 * @param text 元の文の全体。
 * @param span 分ける範囲。
 */
export function tokenizeHtml(
  text: string,
  span: { readonly start: number; readonly end: number },
): readonly HtmlToken[] {
  const tokens: HtmlToken[] = [];
  let at = span.start;
  let textStart = span.start;
  // 閉じる `>` が範囲の中にもうないと分かったら、以後のタグは探さない。探し直すと、長さの2乗の時間がかかる。
  let noMoreClose = false;
  const flush = (to: number): void => {
    if (to > textStart)
      tokens.push({ kind: "text", start: textStart, end: to });
  };
  while (at < span.end) {
    const lt = text.indexOf("<", at);
    if (lt === -1 || lt >= span.end) break;
    at = lt + 1;
    if (text.startsWith("<!--", lt)) {
      flush(lt);
      // `<!-->` と `<!--->` も、コメントである。`<!--` の後ろの `--` から探す。
      const close = text.indexOf("-->", lt + 2);
      const end = close === -1 || close + 3 > span.end ? span.end : close + 3;
      tokens.push({ kind: "comment", start: lt, end });
      at = end;
      textStart = end;
      continue;
    }
    if (text.startsWith("<!", lt) || text.startsWith("<?", lt)) {
      flush(lt);
      tokens.push({ kind: "lt", start: lt, end: lt + 1 });
      textStart = lt + 1;
      continue;
    }
    TAG_START.lastIndex = lt;
    if (!TAG_START.test(text)) continue;
    const close = noMoreClose ? -1 : text.indexOf(">", lt + 1);
    if (close === -1 || close >= span.end) {
      noMoreClose = true;
      flush(lt);
      tokens.push({ kind: "lt", start: lt, end: lt + 1 });
      textStart = lt + 1;
      continue;
    }
    flush(lt);
    tokens.push({ kind: "tag", start: lt, end: close + 1 });
    at = close + 1;
    textStart = close + 1;
  }
  flush(span.end);
  return tokens;
}

// 文字にするタグ。開くタグも、閉じるタグも。
// - 画像などを読み込むタグ(`img`、`picture`、`source`、`video`、`audio`)。GitHub は、コメントを開いた人の画面で、これらを読み込む。下書きでも読み込む。画面には、画像を出さない
// - 中を文字として読む要素(`script`、`style`、`textarea`)。中の `@名前` は、タグで包めない。GitHub は、これらの要素を、サニタイズで外す
const LITERAL_TAG =
  /^<\/?(?:img|picture|source|video|audio|script|style|textarea)(?=[\s/>]|$)/i;

/** タグが、文字にするタグか。 */
export function isLiteralTag(tag: string): boolean {
  return LITERAL_TAG.test(tag);
}

/**
 * HTML の断片の書き換えを求める。
 *
 * - コメントを取り除く。ファクトリーの印を偽らせないため
 * - 文字にするタグ(`isLiteralTag`)と、タグにならない `<` を、`&lt;` にして、文字にする
 * - タグの外の文字にある `@名前` を、`<code>@名前</code>` に包む。HTML の中は、Markdown として読まれないため
 *
 * @param text 元の文の全体。
 * @param span HTML の節の範囲。
 */
export function htmlEdits(
  text: string,
  span: { readonly start: number; readonly end: number },
): { readonly structure: readonly Edit[]; readonly mentions: readonly Edit[] } {
  const structure: Edit[] = [];
  const mentions: Edit[] = [];
  let code = 0;
  const tokens = tokenizeHtml(text, span);
  for (const tag of crossTagMentions(text, tokens)) {
    structure.push({ start: tag.start, end: tag.start + 1, text: "&lt;" });
  }
  for (const token of tokens) {
    switch (token.kind) {
      case "comment":
        structure.push({ start: token.start, end: token.end, text: "" });
        break;
      case "lt":
        structure.push({
          start: token.start,
          end: token.start + 1,
          text: "&lt;",
        });
        break;
      case "tag": {
        const tag = text.slice(token.start, token.end);
        if (isLiteralTag(tag)) {
          structure.push({
            start: token.start,
            end: token.start + 1,
            text: "&lt;",
          });
        }
        code = codeDepth(code, tag);
        break;
      }
      case "text":
        // `<code>` の中は、通知にならない。包み直さない。
        if (code > 0) break;
        for (const word of mentionWords(scanSource(text, token, "html"))) {
          mentions.push({
            start: word.from,
            end: word.to,
            text: `<code>${word.word}</code>`,
          });
        }
        break;
    }
  }
  return { structure, mentions };
}

// 宛先の文字。`@` の後に続くと、宛先になる。
const MENTION_CHARACTER = /^[A-Za-z0-9_]/;

/**
 * `@` で終わる文字と、宛先の文字で始まる文字の間にある、タグを見つける。
 *
 * GitHub は、タグを取り除くことがある(知らない要素は、サニタイズで外す)。外した後は、前後の文字がつながって、`@名前` になる。
 * 実際の木で、つながるかは、ここでは分からない。そのため、間にあるタグは、すべて、文字にする(`<` を `&lt;` にする)。
 *
 * @param text 元の文の全体。
 * @param tokens `tokenizeHtml` が分けた断片。
 * @returns 文字にするタグ。
 */
export function crossTagMentions(
  text: string,
  tokens: readonly HtmlToken[],
): readonly HtmlToken[] {
  const found: HtmlToken[] = [];
  let atEnd = false;
  let between: HtmlToken[] = [];
  for (const token of tokens) {
    if (token.kind !== "text") {
      if (token.kind === "tag") between.push(token);
      continue;
    }
    const drawn = decodedText(text, token, "html");
    if (atEnd && MENTION_CHARACTER.test(drawn.charAt(0)))
      found.push(...between);
    atEnd = drawn.endsWith("@");
    between = [];
  }
  return found;
}

/**
 * HTML の節の中の、タグを文字にする書き換え。
 *
 * @param text 元の文の全体。
 * @param span HTML の節の範囲。
 */
export function escapeTagEdits(
  text: string,
  span: { readonly start: number; readonly end: number },
): readonly Edit[] {
  return tokenizeHtml(text, span)
    .filter((token) => token.kind === "tag")
    .map((token) => ({
      start: token.start,
      end: token.start + 1,
      text: "&lt;",
    }));
}

// `<code>` の入れ子の深さ。開きタグで増やし、閉じタグで減らす。
function codeDepth(depth: number, tag: string): number {
  const match = /^<(\/?)code(?=[\s/>])/i.exec(tag);
  if (match === null) return depth;
  return Math.max(0, depth + (match[1] === "/" ? -1 : 1));
}

/**
 * HTML の断片の、タグの外の文字に、宛先を含む語が残っているかを答える。`<code>` の中は、数えない。
 *
 * @param text 元の文の全体。
 * @param span HTML の節の範囲。
 */
export function htmlHasMention(
  text: string,
  span: { readonly start: number; readonly end: number },
): boolean {
  let code = 0;
  const tokens = tokenizeHtml(text, span);
  if (crossTagMentions(text, tokens).length > 0) return true;
  for (const token of tokens) {
    if (token.kind === "tag") {
      code = codeDepth(code, text.slice(token.start, token.end));
    } else if (
      token.kind === "text" &&
      code === 0 &&
      mentionWords(scanSource(text, token, "html")).length > 0
    ) {
      return true;
    }
  }
  return false;
}

// 開いたままにすると、後ろの文を巻き込む要素。閉じ忘れを、ファクトリーが閉じる。
// 知らない名前(`<Button>` のような、コードの中の型の名前)は、含めない。
const CLOSABLE = new Set([
  "details",
  "summary",
  "pre",
  "code",
  "div",
  "span",
  "p",
  "a",
  "b",
  "i",
  "em",
  "strong",
  "s",
  "del",
  "ins",
  "kbd",
  "sub",
  "sup",
  "blockquote",
  "table",
  "thead",
  "tbody",
  "tr",
  "td",
  "th",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

// 自分の閉じる印でしか閉じない要素。HTML のブロックは、`</pre>` の行まで続く。ほかの要素の閉じる印では、閉じない。
const STICKY = new Set(["pre"]);

/**
 * HTML の断片の並びを読んで、閉じていない要素の名前を、開いた順に返す。
 *
 * 閉じる印は、同じ名前の、一番近い開く印を閉じる。間にある要素も閉じるが、`pre` は、自分の閉じる印でしか閉じない。
 *
 * @param text 元の文の全体。
 * @param spans HTML の節の範囲。文書の順。
 */
export function openElements(
  text: string,
  spans: readonly { readonly start: number; readonly end: number }[],
): readonly string[] {
  let stack: string[] = [];
  for (const span of spans) {
    for (const token of tokenizeHtml(text, span)) {
      if (token.kind !== "tag") continue;
      const tag = text.slice(token.start, token.end);
      const match = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)/.exec(tag);
      const name = match?.[2]?.toLowerCase();
      if (name === undefined || !CLOSABLE.has(name)) continue;
      if (match?.[1] === "/") {
        const at = stack.lastIndexOf(name);
        if (at !== -1) {
          stack = [
            ...stack.slice(0, at),
            ...stack.slice(at + 1).filter((open) => STICKY.has(open)),
          ];
        }
      } else if (!tag.endsWith("/>")) {
        stack.push(name);
      }
    }
  }
  return stack;
}
