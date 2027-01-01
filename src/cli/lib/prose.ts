import { displayWidth, expandTabs } from "@/cli/lib/text";
import { type LineRange, wrapKeepingWords, wrapRanges } from "@/cli/lib/wrap";

/** 読み物の1行の、桁数の上限。端末がどれだけ広くても、これより長い行は作らない。 */
export const READING_WIDTH = 100;

// 折るときの幅の数え方。全角か半角か決まらない文字は、広い方で数える。線の外に出ないようにするため。
const WIDE = { ambiguousWide: true, avoidEdgePunctuation: true } as const;

// 行の頭の、引用の印(`>`)の1つ。字下げを前に置いてよい。
const QUOTE_MARK = /^[ \t]*>/u;

// 行の頭の、箇条書きの印(`-`、`*`、`+`、`1.`、`1)`)。
const BULLET = /^(?:[-*+]|\d{1,9}[.)])[ \t]+/u;

// 見出しの行。`#` の後ろに、空白と文字が続くものだけを見出しとする。
const HEADING = /^#{1,6}[ \t]+(?=\S)/u;

// 文字を、見た目の1つのまとまり(書記素)ごとに分ける。絵文字や結合文字を、途中で切らないため。
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// 字下げと印の後ろに、これより狭い幅しか残らないときは、印の下に揃えず、行の頭から折る。
const MIN_BODY_WIDTH = 12;

/** 読み物の整え方の指定。 */
export type ProseOptions = {
  /** 1行の桁数。左の線などの飾りは含めない。 */
  readonly room: number;
  /** 飾りの幅。タブを空白にするときの、始まりの桁である。 */
  readonly startColumn: number;
  /**
   * Markdown の見出しと `**太字**` を整えるときの、太字にする関数。
   * 色を使えないとき(太字にできない)は undefined にして、書かれたまま出す。
   */
  readonly bold: ((text: string) => string) | undefined;
};

type Parsed = {
  readonly plain: string;
  /** `plain` のうち、太字にする範囲。 */
  readonly bold: readonly LineRange[];
};

// `**` の外側に英数字などが続くときは、太字の印ではない。パス(`src/**/*.ts`)や式(`x**2`)の一部と読む。
// ASCII の英数字と、`/`、`.`、`*`、`_`、`\` である。日本語の文字は、太字の印の外側に続いてよい。
const NOT_A_MARK_NEIGHBOR = /[A-Za-z0-9/.*_\\]/u;

// 書かれたまま残す塊の終わりを返す。`text` の `index` が、塊の始まりでなければ undefined。
// 塊は、コードの `` ` `` の中、リンクの宛先(`](…)`)、URL である。
function literalEnd(text: string, index: number): number | undefined {
  if (text[index] === "`") {
    const close = text.indexOf("`", index + 1);
    return close === -1 ? undefined : close + 1;
  }
  if (text.startsWith("](", index)) {
    const close = text.indexOf(")", index + 2);
    return close === -1 ? undefined : close + 1;
  }
  if (/^https?:\/\//u.test(text.slice(index, index + 8))) {
    const space = text.slice(index).search(/\s/u);
    return space === -1 ? text.length : index + space;
  }
  return undefined;
}

// 太字の終わりの `**` の位置を返す。始まりの `**` の次の位置(`from`)から探す。
// 塊(`literalEnd`)の中は飛ばす。最初に見つけた `**` が終わりにできなければ、太字ではないと決めて undefined にする。
function boldEnd(text: string, from: number): number | undefined {
  let index = from;
  while (index < text.length) {
    const skipped = literalEnd(text, index);
    if (skipped !== undefined) {
      index = skipped;
    } else if (text.startsWith("**", index)) {
      const before = text.charAt(index - 1);
      const after = text.charAt(index + 2);
      const closes =
        index > from && !/\s/u.test(before) && !NOT_A_MARK_NEIGHBOR.test(after);
      return closes ? index : undefined;
    } else {
      index += 1;
    }
  }
  return undefined;
}

// `**文**` を太字の範囲にして、`**` を外す。
// コードの `` ` `` の中と、リンクの宛先と、URL は、書かれたまま残す。
// 迷うときは、書かれたまま残す。終わらない `**`、空白で始まるか終わる `**`、
// 英数字などに続く `**`(`src/**/*.ts`、`x**2`)は、太字の印にしない。
function parseBold(text: string): Parsed {
  let plain = "";
  const bold: LineRange[] = [];
  let index = 0;
  while (index < text.length) {
    const skipped = literalEnd(text, index);
    if (skipped !== undefined) {
      plain += text.slice(index, skipped);
      index = skipped;
      continue;
    }
    if (
      text.startsWith("**", index) &&
      !NOT_A_MARK_NEIGHBOR.test(text.charAt(index - 1)) &&
      !/[\s*]/u.test(text.charAt(index + 2))
    ) {
      const close = boldEnd(text, index + 2);
      if (close !== undefined) {
        const inner = text.slice(index + 2, close);
        bold.push([plain.length, plain.length + inner.length]);
        plain += inner;
        index = close + 2;
        continue;
      }
    }
    plain += text.charAt(index);
    index += 1;
  }
  return { plain, bold };
}

// 範囲の太字を掛けて、折った1行の文字列にする。
function paint(
  parsed: Parsed,
  [start, end]: LineRange,
  bold: (text: string) => string,
): string {
  let result = "";
  let at = start;
  for (const [from, to] of parsed.bold) {
    const left = Math.max(from, start);
    const right = Math.min(to, end);
    if (left >= right) continue;
    result +=
      parsed.plain.slice(at, left) + bold(parsed.plain.slice(left, right));
    at = right;
  }
  return result + parsed.plain.slice(at, end);
}

// 2行目からの字下げ。引用の印は残し、箇条書きの印は、同じ幅の空白にする。
function continuation(quote: string, marker: string | undefined): string {
  return quote + " ".repeat(displayWidth(marker ?? "", WIDE));
}

// 行の頭の、引用の印と字下げ(`quote`)と、箇条書きの印(`marker`)を分ける。
function splitPrefix(line: string): {
  readonly quote: string;
  readonly marker: string | undefined;
} {
  let rest = line;
  let quote = "";
  for (
    let mark = QUOTE_MARK.exec(rest);
    mark !== null;
    mark = QUOTE_MARK.exec(rest)
  ) {
    quote += mark[0];
    rest = rest.slice(mark[0].length);
  }
  const spaces = rest.length - rest.trimStart().length;
  return {
    quote: quote + rest.slice(0, spaces),
    marker: BULLET.exec(rest.slice(spaces))?.[0],
  };
}

// 地の文の1行を、折って、整える。
function textLines(line: string, options: ProseOptions): string[] {
  const { bold } = options;
  if (bold !== undefined && HEADING.test(line)) {
    const plain = line.replace(HEADING, "");
    const parsed: Parsed = { plain, bold: [[0, plain.length]] };
    return wrapRanges(plain, options.room, WIDE).map((range) =>
      paint(parsed, range, bold),
    );
  }
  const { quote, marker } = splitPrefix(line);
  const first = quote + (marker ?? "");
  const hangs = options.room - displayWidth(first, WIDE) >= MIN_BODY_WIDTH;
  const lead = hangs ? first : "";
  const rest = hangs ? continuation(quote, marker) : "";
  const body = line.slice(lead.length);
  if (body.trim() === "") return [line.trimEnd()];
  const parsed: Parsed =
    bold === undefined ? { plain: body, bold: [] } : parseBold(body);
  const inner = options.room - displayWidth(lead, WIDE);
  return wrapRanges(parsed.plain, inner, WIDE).map((range, index) =>
    `${index === 0 ? lead : rest}${bold === undefined ? parsed.plain.slice(...range) : paint(parsed, range, bold)}`.trimEnd(),
  );
}

// コードの1行を、幅で折る。字は変えず、空白も詰めない。折った行は、元の字下げを保つ。
function codeLines(line: string, options: ProseOptions): string[] {
  const indent = line.slice(0, line.length - line.trimStart().length);
  const keeps = displayWidth(indent, WIDE) * 2 <= options.room;
  const lead = keeps ? indent : "";
  const body = line.slice(lead.length);
  const lines: string[] = [];
  let current = "";
  let used = 0;
  const room = options.room - displayWidth(lead, WIDE);
  if (room < 1) return [line];
  for (const { segment } of graphemes.segment(body)) {
    const next = displayWidth(segment, WIDE);
    if (used > 0 && used + next > room) {
      lines.push(current);
      current = "";
      used = 0;
    }
    current += segment;
    used += next;
  }
  lines.push(current);
  return lines.map((text) => `${lead}${text}`);
}

// コードの囲みの、印の文字と長さ。
type Fence = { readonly char: string; readonly length: number };

// 行から、引用の印と箇条書きの印を除いた、残り。囲みは、引用と箇条書きの中にも書ける。
function afterPrefix(line: string): string {
  const { quote, marker } = splitPrefix(line);
  return line.slice(quote.length + (marker?.length ?? 0)).trimStart();
}

// コードの囲みを始める行か。印は、`` ` `` か `~` の3つ以上である。
// `` ` `` の囲みは、後ろの文に `` ` `` を含まないときだけ、囲みである(` ```inline``` text` は、コードの `` ` `` である)。
function openingFence(line: string): Fence | undefined {
  const text = afterPrefix(line);
  const char = text.charAt(0);
  if (char !== "`" && char !== "~") return undefined;
  const length =
    text.length - text.replace(char === "`" ? /^`+/u : /^~+/u, "").length;
  if (length < 3) return undefined;
  if (char === "`" && text.slice(length).includes("`")) return undefined;
  return { char, length };
}

// 囲みを終える行か。同じ文字を、始まりと同じかそれより長く並べただけの行である。
function closesFence(line: string, fence: Fence): boolean {
  const text = afterPrefix(line).trimEnd();
  return text.length >= fence.length && text === fence.char.repeat(text.length);
}

/**
 * 書いた人の文(複数行の Markdown)を、幅に収まる行にする。
 *
 * 折った行は、箇条書きなら文字の始まりに、引用なら `> ` を付けて、番号付きなら番号の後ろに、揃える。
 * `bold` があれば、見出しの `#` を外して太字にし、`**文**` の `**` を外して太字にする。
 * それ以外の Markdown(リンク、コードの `` ` ``、表、画像)は、書かれたまま出す。
 * 英数字などに続く `**`(パスの `a/**` や、式の `x**2`)は、太字の印にしない。コードと、リンクの宛先と、URL の中の `**` も、同じである。
 * コードの囲み(```と~~~)の中は、字を変えず、折っても字下げを保つ。閉じない囲みは、最後までコードとして扱う。
 * 囲みは、始まりの文字と長さを覚え、同じ文字を同じ長さ以上に並べただけの行で終わる。引用と箇条書きの中の囲みも、囲みである。
 * 行は、増やしたり減らしたりしない。折るときの空白と、行の終わりの空白だけを除く。
 *
 * @param text 洗った後の文。前後の空白は、呼び出し側が除く。
 * @param options 1行の桁数と、タブの数え始め、太字にする関数。
 * @returns 折った行。空の行は、空の文字列で残す。
 */
export function proseLines(text: string, options: ProseOptions): string[] {
  let fence: Fence | undefined;
  return text.split("\n").flatMap((raw) => {
    const line = expandTabs(raw.trimEnd(), options.startColumn, WIDE);
    if (fence !== undefined) {
      if (closesFence(line, fence)) fence = undefined;
      return codeLines(line, options);
    }
    fence = openingFence(line);
    if (fence !== undefined) return codeLines(line, options);
    if (line === "") return [""];
    return textLines(line, options);
  });
}

/**
 * 1行の文を、折って、字下げして並べる。語は切らない。
 *
 * 折る幅は、端末がどれだけ広くても、100桁までである。
 * 幅が決まっていなければ(パイプやファイル)、折らない。
 *
 * @param text 洗った後の、1行の文。
 * @param options `first` は1行目の頭に置く字(字下げや番号。装飾を含んでよい)、
 *   `rest` は2行目からの頭(既定は、`first` と同じ幅の空白)、
 *   `width` は端末の幅、`paint` は文に掛ける装飾である。
 * @returns 折った行。
 */
export function flowLines(
  text: string,
  options: {
    readonly first: string;
    readonly rest?: string | undefined;
    readonly width: number | undefined;
    readonly paint?: ((text: string) => string) | undefined;
  },
): string[] {
  const { first, width, paint } = options;
  const rest = options.rest ?? " ".repeat(displayWidth(first));
  // どの行も同じ幅で折るので、頭に置く字の広いほうを引く。
  const head = Math.max(displayWidth(first), displayWidth(rest));
  const pieces =
    width === undefined
      ? [text]
      : wrapKeepingWords(text, Math.min(width, READING_WIDTH) - head);
  return pieces.map(
    (piece, index) =>
      `${index === 0 ? first : rest}${paint === undefined || piece === "" ? piece : paint(piece)}`,
  );
}
