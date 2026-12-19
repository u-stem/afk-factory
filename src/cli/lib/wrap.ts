import { displayWidth, type WidthOptions } from "@/cli/lib/text";

// 文字を、見た目の1つのまとまり(書記素)ごとに分ける。絵文字や結合文字を、途中で切らないため。
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// 行の頭に置かない文字。折る位置が、この文字の前に来たら、前の字を連れて次の行へ送る。
const CLOSERS: ReadonlySet<string> = new Set([
  "。",
  "、",
  "，",
  "．",
  "）",
  "」",
  "』",
  "】",
  "］",
  "〕",
  "｝",
  "〉",
  "》",
  "！",
  "？",
  "：",
  "；",
  "…",
]);

// 日本語の字や句読点の直後に続く、半角の閉じる印。「あ.」や「（あ）,」の `.` と `,` は、行の頭に置かない。
const ASCII_CLOSERS: ReadonlySet<string> = new Set([
  ".",
  ",",
  ")",
  "]",
  "?",
  "!",
  ":",
  ";",
]);

// 行の終わりに置かない文字。折る位置が、この文字の後に来たら、次の行へ送る。
const OPENERS: ReadonlySet<string> = new Set([
  "（",
  "「",
  "『",
  "【",
  "［",
  "〔",
  "｛",
  "〈",
  "《",
]);

/** 折り方の指定。 */
export type WrapOptions = WidthOptions & {
  /**
   * 句読点と閉じ括弧を行の頭に、開き括弧を行の終わりに、置かないか。
   * 置かないときは、前の字を連れて、次の行へ送る。行は、幅を超えない。
   */
  readonly avoidEdgePunctuation?: boolean;
};

/** 折った1行の、元の文字列での範囲(終わりは含まない)。 */
export type LineRange = readonly [start: number, end: number];

// 折る単位。英数字の語は、1つの単位にする。全角の字は、1字ずつの単位にする。
type Atom = {
  readonly start: number;
  readonly end: number;
  readonly width: number;
  /** 空白で区切られた、半角の語か。語が幅より長いときだけ、途中で折る。 */
  readonly word: boolean;
  readonly closer: boolean;
  readonly opener: boolean;
};

// 行に置いた単位と、その前の空白の幅。
type Placed = { readonly atom: Atom; readonly gap: number };

type Token =
  | { readonly kind: "space"; readonly width: number; readonly start: number }
  | { readonly kind: "atom"; readonly atom: Atom };

function isSpace(segment: string): boolean {
  return /^\s+$/u.test(segment);
}

// 文字列を、空白と、折る単位に分ける。半角の字(幅が1以下)の連なりは、1つの語にまとめる。
function tokenize(text: string, options: WidthOptions | undefined): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  for (const { segment } of graphemes.segment(text)) {
    const start = index;
    const end = index + segment.length;
    index = end;
    const width = displayWidth(segment, options);
    if (isSpace(segment)) {
      tokens.push({ kind: "space", width, start });
      continue;
    }
    const last = tokens.at(-1);
    // 全角の字のすぐ後ろに続く半角の閉じる印は、語に含めず、単位にする。
    const afterWide = last?.kind === "atom" && !last.atom.word;
    const closer =
      (width >= 2 || afterWide) &&
      (CLOSERS.has(segment) || (width < 2 && ASCII_CLOSERS.has(segment)));
    if (width < 2 && !closer && last?.kind === "atom" && last.atom.word) {
      tokens[tokens.length - 1] = {
        kind: "atom",
        atom: {
          ...last.atom,
          end,
          width: last.atom.width + width,
        },
      };
      continue;
    }
    tokens.push({
      kind: "atom",
      atom: {
        start,
        end,
        width,
        word: width < 2 && !closer,
        closer,
        opener: width >= 2 && OPENERS.has(segment),
      },
    });
  }
  return tokens;
}

// 幅より長い語を、書記素の境目で、幅に収まる塊に分ける。最後の塊は、`tail` に分ける。
function splitWord(
  text: string,
  atom: Atom,
  width: number,
  options: WidthOptions | undefined,
): { readonly chunks: readonly Atom[]; readonly tail: Atom } {
  const chunks: Atom[] = [];
  let start = atom.start;
  let used = 0;
  let index = atom.start;
  for (const { segment } of graphemes.segment(
    text.slice(atom.start, atom.end),
  )) {
    const next = displayWidth(segment, options);
    if (used > 0 && used + next > width) {
      chunks.push({ ...atom, start, end: index, width: used });
      start = index;
      used = 0;
    }
    used += next;
    index += segment.length;
  }
  return { chunks, tail: { ...atom, start, end: index, width: used } };
}

/**
 * 1行の文字列を、幅に収まるよう折る。折った行の、元の文字列での範囲を返す。
 *
 * 折る位置は、次のとおりである。
 * - 英数字の語、パス、コミット、URL の途中では折らない。幅より長い語だけ、途中で折る
 * - 全角の字の間は、どこでも折ってよい
 * - 折る位置の空白は、行に残さない
 *
 * `avoidEdgePunctuation` が真なら、句読点と閉じ括弧は行の頭に、開き括弧は行の終わりに置かない。
 *
 * @param text 折る文字列。1行であること。タブは、先に `expandTabs` で空白にする。
 * @param width 1行の桁数。1 未満なら折らない。
 * @param options 幅の数え方と、折り方。
 * @returns 折った行の範囲。幅に収まるなら、全体の1行。
 */
export function wrapRanges(
  text: string,
  width: number,
  options?: WrapOptions,
): LineRange[] {
  if (width < 1 || displayWidth(text, options) <= width) {
    return [[0, text.length]];
  }
  const ranges: LineRange[] = [];
  let line: Placed[] = [];
  let used = 0;
  // 先頭の空白(字下げ)は、最初の行の、最初の単位の前の空白として残す。
  let lead = 0;
  let pending = 0;

  const widthOf = (items: readonly Placed[]) =>
    items.reduce((sum, item) => sum + item.gap + item.atom.width, 0);
  const flush = () => {
    const first = line[0];
    const last = line.at(-1);
    if (first !== undefined && last !== undefined) {
      const keepsLead = ranges.length === 0 && first.gap > 0;
      ranges.push([keepsLead ? 0 : first.atom.start, last.atom.end]);
    }
    line = [];
    used = 0;
  };
  const place = (atom: Atom, gap: number) => {
    line.push({ atom, gap });
    used += gap + atom.width;
  };
  // 幅より長い語は、塊に分けて置く。最後の塊は、続く語が付けられるよう、行に残す。
  const placeLongWord = (atom: Atom) => {
    const { chunks, tail } = splitWord(text, atom, width, options);
    for (const chunk of chunks) {
      place(chunk, 0);
      flush();
    }
    place(tail, 0);
  };
  // 行の終わりから、次の行へ連れて送る単位を取り出す。
  const takeCarried = (atom: Atom): Placed[] => {
    const carried: Placed[] = [];
    if (options?.avoidEdgePunctuation !== true) return carried;
    // 閉じる印の前の字を、連れて送る。その字も閉じる印なら、さらに前の字も連れて送る。
    while (atom.closer && line.length > 1) {
      carried.unshift(...line.splice(-1));
      if (carried[0]?.atom.closer !== true) break;
    }
    while (line.length > 1 && line.at(-1)?.atom.opener === true) {
      carried.unshift(...line.splice(-1));
    }
    return carried;
  };

  for (const token of tokenize(text, options)) {
    if (token.kind === "space") {
      if (line.length > 0) pending += token.width;
      else lead += token.width;
      continue;
    }
    const { atom } = token;
    const gap = line.length === 0 ? lead : pending;
    pending = 0;
    if (used + gap + atom.width <= width) {
      place(atom, gap);
      continue;
    }
    if (line.length === 0) {
      if (atom.word) placeLongWord(atom);
      else place(atom, 0);
      continue;
    }
    // 収まらない。行を閉じて、次の行に置く。連れて送る単位があれば、先に次の行へ置く。
    const before = [...line];
    let carried = takeCarried(atom);
    // 連れて送る単位が、閉じる印だけの連なりのときと、行の半分を超えるときと、次の行に収まらないときは、送らない。
    // 送ると、1字だけの短い行や、収まらない行ができるためである。そのときは、閉じる印を、行の頭に置く。
    const carriedWidth = widthOf(carried) - (carried[0]?.gap ?? 0);
    if (
      carried[0]?.atom.closer === true ||
      carriedWidth * 2 > width ||
      carriedWidth + gap + atom.width > width
    ) {
      line = before;
      carried = [];
    }
    flush();
    carried.forEach((item, index) => {
      place(item.atom, index === 0 ? 0 : item.gap);
    });
    if (carried.length === 0 && atom.word && atom.width > width) {
      placeLongWord(atom);
    } else {
      place(atom, carried.length === 0 ? 0 : gap);
    }
  }
  flush();
  return ranges.length === 0 ? [[0, text.length]] : ranges;
}

/**
 * 1行の文字列を、幅に収まるよう折る。折り方は `wrapRanges` と同じである。
 *
 * 端末は、幅を超えた文字を、次の行の頭に送る。折り返された先は、行の頭の飾り(左の線など)から外れるので、
 * 飾りを付ける側が、先に折って、折った行ごとに飾りを付ける。
 *
 * @param text 折る文字列。1行であること。タブは、先に `expandTabs` で空白にする。
 * @param width 1行の桁数。1 未満なら折らない。
 * @param options 幅の数え方と、折り方。
 * @returns 折った行。幅に収まるなら、そのまま1行。1つの書記素が幅より広いときは、それだけで1行にする。
 */
export function wrapText(
  text: string,
  width: number,
  options?: WrapOptions,
): string[] {
  return wrapRanges(text, width, options).map(([start, end]) =>
    text.slice(start, end),
  );
}

/**
 * 折るときに、途中で切らない語のうち、最も広いものの幅を数える。
 *
 * 英数字の語、パス、コミット、URL は、1つの語である。全角の字は、1字が1つの語である。
 * この幅より狭くは折れない。表の列を折るとき、語を切らないために、折る幅の下限に使う。
 *
 * @param text 数える文字列。
 * @param options 幅の数え方。
 */
export function longestWord(text: string, options?: WidthOptions): number {
  return Math.max(
    0,
    ...tokenize(text, options).map((token) =>
      token.kind === "atom" ? token.atom.width : 0,
    ),
  );
}

// 並べた項目の区切り。`a · b · c` のように、点でつないだ文は、この区切りで折る。
const LIST_SEPARATOR = " · ";

/**
 * 1行の文字列を、語を切らずに折る。語が幅より長ければ、その行は幅を超える。
 *
 * パス、URL、ID、リポジトリ名を、利用者がそのままコピーできるようにするための折り方である。
 * 句読点と括弧は、行の端に置かない。
 * `a · b · c` のように点でつないだ文は、区切りで折り、項目の途中では折らない。
 * 折った行の終わりの区切りは、省く。1つの項目だけで幅を超えるときは、その項目を語の間で折る。
 *
 * @param text 折る文字列。1行であること。
 * @param width 1行の桁数。
 * @returns 折った行。
 */
export function wrapKeepingWords(text: string, width: number): string[] {
  const wrap = (part: string) =>
    wrapText(part, Math.max(width, longestWord(part)), {
      avoidEdgePunctuation: true,
    });
  if (!text.includes(LIST_SEPARATOR)) return wrap(text);
  const lines: string[] = [];
  let current = "";
  for (const entry of text.split(LIST_SEPARATOR)) {
    const joined = `${current}${LIST_SEPARATOR}${entry}`;
    if (current !== "" && displayWidth(joined) <= width) {
      current = joined;
      continue;
    }
    for (const piece of wrap(entry)) {
      if (current !== "") lines.push(current);
      current = piece;
    }
  }
  lines.push(current);
  return lines;
}
