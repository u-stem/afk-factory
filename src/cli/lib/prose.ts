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

// コードの囲みの、始まりと終わりの行。
const FENCE = /^[ \t]*(?:>[ \t]*)*(?:```|~~~)/u;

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

// `**文**` を太字の範囲にして、`**` を外す。コードの `` ` `` の中は、書かれたまま残す。
// 終わらない `**` と、空白で始まるか終わる `**` は、書かれたまま残す。
function parseBold(text: string): Parsed {
  let plain = "";
  const bold: LineRange[] = [];
  let index = 0;
  while (index < text.length) {
    if (text[index] === "`") {
      const close = text.indexOf("`", index + 1);
      if (close !== -1) {
        plain += text.slice(index, close + 1);
        index = close + 1;
        continue;
      }
    }
    if (text.startsWith("**", index)) {
      const close = text.indexOf("**", index + 2);
      const inner = close === -1 ? "" : text.slice(index + 2, close);
      if (inner !== "" && inner.trim() === inner) {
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

/**
 * 書いた人の文(複数行の Markdown)を、幅に収まる行にする。
 *
 * 折った行は、箇条書きなら文字の始まりに、引用なら `> ` を付けて、番号付きなら番号の後ろに、揃える。
 * `bold` があれば、見出しの `#` を外して太字にし、`**文**` の `**` を外して太字にする。
 * それ以外の Markdown(リンク、コードの `` ` ``、表、画像)は、書かれたまま出す。
 * コードの囲み(```)の中は、字を変えず、折っても字下げを保つ。閉じない囲みは、最後までコードとして扱う。
 * 行は、増やしたり減らしたりしない。折るときの空白と、行の終わりの空白だけを除く。
 *
 * @param text 洗った後の文。前後の空白は、呼び出し側が除く。
 * @param options 1行の桁数と、タブの数え始め、太字にする関数。
 * @returns 折った行。空の行は、空の文字列で残す。
 */
export function proseLines(text: string, options: ProseOptions): string[] {
  let inFence = false;
  return text.split("\n").flatMap((raw) => {
    const line = expandTabs(raw.trimEnd(), options.startColumn, WIDE);
    if (FENCE.test(line)) {
      inFence = !inFence;
      return codeLines(line, options);
    }
    if (inFence) return codeLines(line, options);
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
  const pieces =
    width === undefined
      ? [text]
      : wrapKeepingWords(
          text,
          Math.min(width, READING_WIDTH) - displayWidth(first),
        );
  return pieces.map(
    (piece, index) =>
      `${index === 0 ? first : rest}${paint === undefined || piece === "" ? piece : paint(piece)}`,
  );
}
