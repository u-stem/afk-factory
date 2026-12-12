/** 元の文の、1か所の書き換え。`start` から `end` の手前までを、`text` に置き換える。`start` と `end` が同じなら、挿入である。 */
export type Edit = {
  readonly start: number;
  readonly end: number;
  readonly text: string;
};

/**
 * 書き換えを、元の文に当てる。
 *
 * 書き換えの外の文字は、1文字も変えない。前から後ろの順に当てる。前の書き換えの範囲に入る書き換えは、当てない。
 * 当てなかった書き換えは、呼ぶ側が、書き換えた後の文を読み直して、もう一度求める。
 *
 * @param text 元の文。
 * @param edits 書き換え。順序は問わない。
 */
export function applyEdits(text: string, edits: readonly Edit[]): string {
  const sorted = edits.toSorted((a, b) => a.start - b.start || a.end - b.end);
  let out = "";
  let at = 0;
  for (const edit of sorted) {
    if (edit.start < at) continue;
    out += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return out + text.slice(at);
}

/** `@` の後に、宛先の文字が続く並び。通知の宛先として読める形。 */
export const MENTION_SHAPE = /@[A-Za-z0-9_]/;

// 通知の宛先を含む、語の文字。`@types/node`、`@acme/web`、`react@18`、`a@example.com` の全体を、1つの語として読む。
const WORD_CHARACTER = /^[A-Za-z0-9_.+/@~-]$/;

// 名前の文字参照のうち、ASCII の記号になるもの。通知の宛先と、パスの区切りに関わるものを、すべて持つ。
// 名前を知らない参照は、そのままの文字として読む。英数字になる名前の参照は、ない。
const NAMED_REFERENCES: Readonly<Record<string, string>> = {
  excl: "!",
  quot: '"',
  QUOT: '"',
  num: "#",
  dollar: "$",
  percnt: "%",
  amp: "&",
  AMP: "&",
  apos: "'",
  lpar: "(",
  rpar: ")",
  ast: "*",
  midast: "*",
  plus: "+",
  comma: ",",
  period: ".",
  sol: "/",
  colon: ":",
  semi: ";",
  lt: "<",
  LT: "<",
  equals: "=",
  gt: ">",
  GT: ">",
  quest: "?",
  commat: "@",
  lsqb: "[",
  lbrack: "[",
  bsol: "\\",
  rsqb: "]",
  rbrack: "]",
  Hat: "^",
  lowbar: "_",
  UnderBar: "_",
  grave: "`",
  DiacriticalGrave: "`",
  lcub: "{",
  lbrace: "{",
  verbar: "|",
  vert: "|",
  VerticalLine: "|",
  rcub: "}",
  rbrace: "}",
};

// 数値の文字参照が、置き換えの文字(U+FFFD)になる範囲。CommonMark と同じ。
function isUnusableCodePoint(code: number): boolean {
  return (
    code < 9 ||
    code === 11 ||
    (code > 13 && code < 32) ||
    (code > 126 && code < 160) ||
    (code > 55_295 && code < 57_344) ||
    (code > 64_975 && code < 65_008) ||
    (code & 65_535) === 65_535 ||
    (code & 65_535) === 65_534 ||
    code > 1_114_111
  );
}

// 文字参照(`&#64;`、`&#x40;`、`&commat;`)を、文字にする。名前を知らなければ、undefined。
function decodeReference(token: string): string | undefined {
  const body = token.slice(1).replace(/;$/, "");
  const hex = /^#[xX]([0-9A-Fa-f]+)$/.exec(body);
  const decimal = /^#([0-9]+)$/.exec(body);
  const digits = hex?.[1] ?? decimal?.[1];
  if (digits === undefined) return NAMED_REFERENCES[body];
  const code = Number.parseInt(digits, hex === null ? 10 : 16);
  return isUnusableCodePoint(code) ? "\uFFFD" : String.fromCodePoint(code);
}

/** 読んだ1文字。`char` は描画した後の文字で、`start` から `end` の手前までが、元の文での書き方。 */
export type ScannedChar = {
  readonly char: string;
  readonly start: number;
  readonly end: number;
};

// 文字参照の書き方。`&#64;`、`&#x40;`、`&commat;`。
const REFERENCE = String.raw`&(?:#[0-9]{1,7}|#[xX][0-9A-Fa-f]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});`;

// Markdown の字句。バックスラッシュで書く記号(ASCII の記号だけ)、文字参照、1文字。
const MARKDOWN_TOKEN = new RegExp(
  String.raw`\\[!-/:-@\[-` + "`" + String.raw`{-~]|${REFERENCE}|[\s\S]`,
  "gu",
);

// HTML の中の文字参照。数値の参照は、`;` がなくても、ブラウザが文字にする(`&#64octocat` は `@octocat`)。
const HTML_REFERENCE = String.raw`&(?:#[0-9]+;?|#[xX][0-9A-Fa-f]+;?|[A-Za-z][A-Za-z0-9]{1,31};)`;

// HTML の字句。文字参照と、1文字。HTML の中の `\` は、ふつうの文字である。
const HTML_TOKEN = new RegExp(`${HTML_REFERENCE}|[\\s\\S]`, "gu");

/**
 * 元の文の範囲を、描画した後の文字に分けて読む。
 *
 * 文字参照(`&#64;`)と、バックスラッシュで書いた記号(`\@`、Markdown のときだけ)は、1文字として読む。
 * それぞれの文字が、元の文のどこを書き換えれば消せるかを、位置で持つ。
 *
 * @param text 元の文の全体。
 * @param span 読む範囲。
 * @param mode `markdown` は、バックスラッシュの書き方も読む。`html` は、文字参照だけ。
 */
export function scanSource(
  text: string,
  span: { readonly start: number; readonly end: number },
  mode: "markdown" | "html",
): readonly ScannedChar[] {
  const chars: ScannedChar[] = [];
  const pattern = mode === "markdown" ? MARKDOWN_TOKEN : HTML_TOKEN;
  for (const match of text.slice(span.start, span.end).matchAll(pattern)) {
    const token = match[0];
    const start = span.start + match.index;
    const end = start + token.length;
    if (token.length > 1 && token.startsWith("\\")) {
      chars.push({ char: token.slice(1), start, end });
    } else if (token.length > 1) {
      // 文字参照。名前を知らない参照は、そのままの文字として読む。
      const decoded = decodeReference(token);
      if (decoded === undefined) {
        chars.push(
          ...Array.from(token, (char, index) => ({
            char,
            start: start + index,
            end: start + index + 1,
          })),
        );
      } else {
        chars.push({ char: decoded, start, end });
      }
    } else {
      chars.push({ char: token, start, end });
    }
  }
  return chars;
}

/**
 * 元の文の範囲を、描画した後の文字列にする。
 *
 * @param text 元の文の全体。
 * @param span 読む範囲。
 * @param mode `markdown` か `html`。
 */
export function decodedText(
  text: string,
  span: { readonly start: number; readonly end: number },
  mode: "markdown" | "html",
): string {
  return scanSource(text, span, mode)
    .map((item) => item.char)
    .join("");
}

/** 宛先を含む語。`from` と `to` は元の文の範囲で、`word` は描画した後の文字。 */
export type MentionWord = {
  readonly from: number;
  readonly to: number;
  readonly word: string;
};

// 語の文字の並び。語でない文字は、改行の1文字にして、位置を、読んだ文字の並びと1対1にそろえる。
const WORD_RUN = /[A-Za-z0-9_.+/@~-]+/g;

/**
 * 読んだ文字から、通知の宛先を含む語を見つける。
 *
 * 語は、`[A-Za-z0-9_.+/@~-]` の並びである。`@` の後に宛先の文字が続く語だけを返す。
 * 語の両端の `.`、`+`、`/`、`-` は、語に含めない。文末の `.` や、パスの `/` を、包まないため。
 *
 * @param scanned `scanSource` が読んだ文字。
 */
export function mentionWords(
  scanned: readonly ScannedChar[],
): readonly MentionWord[] {
  // 1文字が1つの文字になるものだけを、語の文字として残す。ほかは、語を切る。
  const line = scanned
    .map((item) => (WORD_CHARACTER.test(item.char) ? item.char : "\n"))
    .join("");
  return [...line.matchAll(WORD_RUN)].flatMap((run) => {
    const edge = run[0].search(/[^.+/-]/);
    const tail = run[0].search(/[.+/-]*$/);
    const picked = scanned.slice(
      run.index + Math.max(edge, 0),
      run.index + tail,
    );
    const word = picked.map((item) => item.char).join("");
    if (!MENTION_SHAPE.test(word)) return [];
    const range = picked.reduce(
      (all, item) => ({
        from: Math.min(all.from, item.start),
        to: Math.max(all.to, item.end),
      }),
      { from: Number.POSITIVE_INFINITY, to: 0 },
    );
    return [{ ...range, word }];
  });
}

/**
 * 文を、コードの範囲(`` `…` ``)に包む。
 *
 * 文が、バッククォートで始まるか終わるときは、両端に空白を足す。コードの範囲は、両端の空白を1つずつ除いて描画する。
 *
 * @param content 包む文。
 * @param fence 包むバッククォートの並び。
 */
export function codeSpan(content: string, fence: string): string {
  const pad = content.startsWith("`") || content.endsWith("`") ? " " : "";
  return `${fence}${pad}${content}${pad}${fence}`;
}
