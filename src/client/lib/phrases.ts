import { loadDefaultJapaneseParser } from "budoux";

// モデルの読み込みは1度だけにする。
// 入口は linkedom を読むが、ブラウザ向けのバンドルでは、パッケージの browser の指定で外れる。
const parser = loadDefaultJapaneseParser();

// ASCII の記号。
const SYMBOL = "[!-/:-@[-`{-~]";
const HAS_SYMBOL = new RegExp(SYMBOL);
// 空白を含まない ASCII の並び。全角の文字は含めない。
// 記号を含むか(URL や `owner/name` か)は、並びごとに後から確かめる。
// 記号を含む並びを1つの正規表現で探すと、記号のない長い並びで、位置ごとに読み直して遅くなるため。
const ASCII_RUN = /[!-~]+/g;
// 記号の連なりと、その両隣の英数字。
const AROUND_SYMBOLS = new RegExp(
  `[0-9A-Za-z]?(?:${SYMBOL}[0-9A-Za-z]?)+`,
  "g",
);
// 日本語の文字。句読点とかぎ括弧、かな、漢字(拡張 A と互換を含む)、全角と半角の形。
// 英語の文の、ほかの ASCII 以外の文字(“”、é、— など)は含めない。英語の文の空白で、今までどおり改行させるため。
// 基本多言語面の外の文字(サロゲートペア)も含めない。長い部分を 12 文字ごとに区切るときに、ペアを途中で分けないため。
// その文字の隣の空白は、包まずに残る(改行しうる)。
const JAPANESE =
  "[\\u3001-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff01-\\uff9f]";
// 前の文字に付く印(合成用の発音記号、合成用の濁点と半濁点、異体字セレクタ)。
// 包む部分の端で、文字と印を別々にしないため。
const MARKS = "[\\u0300-\\u036f\\u3099\\u309a\\ufe00-\\ufe0f]*";
// 英数字と日本語の間の、1つの空白と、その両隣の1文字ずつ(付いている印を含む)。向きごとに分ける。
// 1つの正規表現で両方の向きを探すと、`b の o` のように重なる2つの、後ろを見落とすため。
const LATIN_THEN_JAPANESE = new RegExp(
  `[!-~]${MARKS} ${JAPANESE}${MARKS}`,
  "g",
);
const JAPANESE_THEN_LATIN = new RegExp(
  `${JAPANESE}${MARKS} [!-~]${MARKS}`,
  "g",
);
// 途中で改行させない部分の、最長の文字数。`----…` や `a/b/c/…` のような長く密な並びを
// 1つの部分にすると、どこでも折り返せず、枠からはみ出すため。
// 15px の文字で 120px の枠に収まる長さにする。16 文字の `a/b/c/d/e/f/g/h/` は、Chrome で 120px を超えた。
const MAX_KEPT_LENGTH = 12;

// 記号を含む並びの、内側の位置(並びの先頭と末尾を除く)を返す。
function insideSymbolRuns(text: string): ReadonlySet<number> {
  const inside = new Set<number>();
  for (const match of text.matchAll(ASCII_RUN)) {
    if (!HAS_SYMBOL.test(match[0])) continue;
    for (let at = match.index + 1; at < match.index + match[0].length; at++) {
      inside.add(at);
    }
  }
  return inside;
}

/**
 * 日本語の文を、改行してよい切れ目(文節)で分ける。
 *
 * Safari には `word-break: auto-phrase` がないので、BudouX の日本語のモデルで分ける。
 * モデルは URL の `?` の後などでも分けるので、記号を含む並び(URL や `owner/name`)の中の切れ目は、つなぎ直す。
 *
 * @param text 分ける文。
 * @returns 文節の並び。つなげると元の文に戻る。空文字なら空の並び。
 */
export function splitPhrases(text: string): readonly string[] {
  if (text === "") return [];
  const inside = insideSymbolRuns(text);
  // モデルの切れ目のうち、記号を含む並びの内側にないものだけで切る。
  const cuts: number[] = [];
  let at = 0;
  for (const phrase of parser.parse(text)) {
    if (at > 0 && !inside.has(at)) cuts.push(at);
    at += phrase.length;
  }
  const ends = [...cuts, text.length];
  return [0, ...cuts].map((start, index) => text.slice(start, ends[index]));
}

/** 文節の中の部分。`keepTogether` の部分は、途中で改行させない。 */
export type PhrasePart = {
  readonly text: string;
  readonly keepTogether: boolean;
};

/**
 * 途中で改行させない部分(`splitKeptTogether`)を包む要素の class。`Phrases` と Markdown の本文で使う。
 *
 * 行の中の要素(inline)のまま、中だけ改行させない。前後の文字との間の改行は、包む前と変わらない。
 * 行の中の要素なので、リンクの下線もそのまま引かれ、`line-clamp` の行の数え方も変わらない。
 */
export const KEEP_TOGETHER_CLASS = "whitespace-nowrap";

/**
 * 文節を、途中で改行させない部分と、それ以外に分ける。
 *
 * ブラウザは、英数字の並びの中でも `/` や `-` の後で改行する(Unicode の改行の規則)。`keep-all` でも止まらない。
 * 改行が起きるのは記号の前後だけなので、ASCII の記号の連なりと、その両隣の英数字を、途中で改行させない部分にする。
 * 英数字どうしの間は、もともと改行されない。そこを包まずに残すと、1行に収まらないほど長い URL だけが、
 * `overflow-wrap: anywhere` でそこから折り返す。
 * 記号を含む並びが短ければ、どこでも改行されないので、まるごと次の行へ送られる。
 * 全角の文字は、記号の連なりの部分には含めない。
 * 英数字と日本語の間の1つの空白でも、改行しない(`owner です` の `です` が行頭に来ないため)。
 * 空白と、その両隣の1文字ずつを包む。英数字の語を丸ごと包まないので、1行に収まらない長い語も折り返せる。
 * 文節の先頭や末尾の空白は、両隣の片方が文節の外にあるので包まず、そこで改行できる。
 * 12 文字を超える密な並び(`----…` や `a/b/c/…`)は、12 文字ごとに包まない文字を1つ残し、そこで折り返せるようにする。
 * 包んだ部分の境目では、Safari が文字の詰め(カーニング)を切るので、幅がわずかに変わる(英小文字で 1px 未満)。
 * 並びをまるごと1つの要素で包むと、長い URL を折り返せないので、こちらを選ぶ。
 *
 * @param phrase 分ける文節(`splitPhrases` の1つ)。
 * @returns 部分の並び。つなげると元の文節に戻る。空文字なら空の並び。
 */
export function splitKeptTogether(phrase: string): readonly PhrasePart[] {
  const parts: PhrasePart[] = [];
  // 包まない文字は、前の包まない部分につなげる。
  const pushLoose = (text: string) => {
    if (text === "") return;
    const last = parts.at(-1);
    if (last?.keepTogether === false)
      parts[parts.length - 1] = { ...last, text: last.text + text };
    else parts.push({ text, keepTogether: false });
  };
  // 包む範囲。重なるか、すき間なく続く範囲は、1つにつなぐ。
  const found = [AROUND_SYMBOLS, LATIN_THEN_JAPANESE, JAPANESE_THEN_LATIN]
    .flatMap((pattern) => [...phrase.matchAll(pattern)])
    .map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
    }))
    .sort((a, b) => a.start - b.start);
  const stretches: { start: number; end: number }[] = [];
  for (const { start, end } of found) {
    const last = stretches.at(-1);
    if (last !== undefined && start <= last.end) {
      last.end = Math.max(last.end, end);
    } else {
      stretches.push({ start, end });
    }
  }
  let rest = 0;
  for (const { start, end } of stretches) {
    pushLoose(phrase.slice(rest, start));
    // 最長の文字数を超えるときだけ、超える手前で1文字を包まずに残し、そこで折り返せるようにする。
    // 包んだ部分どうしを接して並べると、Safari は、1行に収まらなくてもその境目で折り返さないため。
    let from = start;
    while (end - from > MAX_KEPT_LENGTH) {
      parts.push({
        text: phrase.slice(from, from + MAX_KEPT_LENGTH),
        keepTogether: true,
      });
      pushLoose(phrase.charAt(from + MAX_KEPT_LENGTH));
      from += MAX_KEPT_LENGTH + 1;
    }
    // 1文字だけなら、中に改行の位置がない。
    const tail = phrase.slice(from, end);
    if (tail.length < 2) pushLoose(tail);
    else parts.push({ text: tail, keepTogether: true });
    rest = end;
  }
  pushLoose(phrase.slice(rest));
  return parts;
}
