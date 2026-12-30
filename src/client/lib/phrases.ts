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
// 基本多言語面の外の文字(サロゲートペア)も含めない。長い部分を12文字ごとに区切るときに、ペアを途中で分けないため。
// その文字の隣の空白は、包まずに残る(改行しうる)。
const JAPANESE =
  "[\\u3001-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff01-\\uff9f]";
// 前の文字に付く印(合成用の発音記号、合成用の濁点と半濁点、異体字セレクタ)。
// 包む部分の端で、文字と印を別々にしないため。
const MARK = "[\\u0300-\\u036f\\u3099\\u309a\\ufe00-\\ufe0f]";
const IS_MARK = new RegExp(MARK);
const MARKS = `${MARK}*`;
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
// 全角の開きかっこと、その後の英数字1文字(付いている印を含む)。
// ブラウザは、開きかっこの後ろ、英数字の前でも改行することがあり、行の終わりに開きかっこだけが残るため。
// 英数字と日本語の間の空白と同じく、かっこと1文字だけを包み、語を丸ごとは包まない。
const OPENING_BRACKET_THEN_LATIN = new RegExp(
  `[（「『【〔［｛〈《][0-9A-Za-z]${MARKS}`,
  "g",
);
// 下の「1文字」は、絵文字などの2つの符号の組(サロゲートペア)も1文字と数える(`u`)。組を途中で分けると、文字が化けるため。
// ASCII の閉じかっこと、その前の1文字、後ろの文末の句読点。
// 文の終わりの `勧める)。` の `)。` だけが次の行に残らないよう、前の1文字から包む。
// 全角の閉じかっこは、モデルが前の文節につなげるので、ここでは扱わない。
const CLOSING_BRACKETS = "[)\\]}]";
const CLOSING_BRACKETS_THEN_PUNCTUATION = new RegExp(
  `[^\\s)\\]}]${MARKS}${CLOSING_BRACKETS}+[。、，．！？]*`,
  "gu",
);
// ASCII の開きかっこと、その後の1文字。行の終わりに、開きかっこだけが残らないため。
// `<` は、`名前 <メールアドレス>` のように、すぐ後に文字が続くときだけ当たる(`a < b` には当たらない)。
const OPENING_ASCII_BRACKET_THEN_CHARACTER = new RegExp(
  `[([{<][^\\s)\\]}]${MARKS}`,
  "gu",
);
// 中黒の区切りと、その後の空白と、後ろの1文字(付いている印を含む)。
// 区切りだけが行の終わりに残らず、続く語と一緒に次の行へ移るため。
const SEPARATOR_THEN_CHARACTER = new RegExp(`· [^\\s]${MARKS}`, "gu");
// 項目の名前と数の間のコロンと空白と、その両隣の1文字(付いている印を含む)。「確認できなかった:」と「12件」を別の行に分けないため。
// 名前だけが強調のときは、前の1文字が隣の要素にあるので、コロンからでも当てる。
// 数は4桁まで包む。狭い幅で、「1」と「2件」に分けないため。長い数字は、折り返せるように残す。
const COLON_THEN_NUMBER = new RegExp(`(?:[^\\s]${MARKS})?: [0-9]{1,4}`, "gu");
const STARTS_WITH_CLOSING_BRACKET = new RegExp(`^${CLOSING_BRACKETS}`);
// 途中で改行させない部分の、最長の文字数。`----…` や `a/b/c/…` のような長く密な並びを
// 1つの部分にすると、どこでも折り返せず、枠からはみ出すため。
// 15px の文字で 120px の枠に収まる長さにする。16文字の `a/b/c/d/e/f/g/h/` は、Chrome で 120px を超えた。
const MAX_KEPT_LENGTH = 12;

/**
 * 文の前後にある、隣の要素の文字。Markdown の本文で、リンクや強調、`code` など、行の中の要素の端をまたいで決まりを当てるために渡す。
 *
 * 見るのは、`before` の最後の1文字(付いている印を含む)と、`after` の最初の1文字だけである。
 * 隣の要素の端が記号の並び(`v1.2` の `1.2` など)なら、隣はないものとして扱う。その並びは、隣の要素の中で包まれるため。
 * ただし、隣の要素の中を包まずにそのまま出す(`code` など)なら、`beforeKeptAsIs` か `afterKeptAsIs` を真にする。
 * 記号の並びでも隣として扱い、`` `notify()` を`` の空白でも改行させない。
 */
export type PhraseEdges = {
  readonly before?: string;
  readonly beforeKeptAsIs?: boolean;
  readonly after?: string;
  readonly afterKeptAsIs?: boolean;
};

// 記号の並びで終わるか始まるか。隣の要素の端がそうなら、`code` などの中でない限り、その要素の中で包まれている(`splitKeptTogether`)。
// そこへ端の空白の部分を接して包むと、包んだ部分どうしが接し、どこでも折り返せなくなる(12文字の上限が効かない)。
// 包まれた部分の端は、記号か、記号の後の英数字1文字なので、端の2文字だけを見る。
// 末尾の文字に付く印も包まれるので、末尾では印を飛ばして見る。
const ENDS_WITH_SYMBOL_RUN = new RegExp(`${SYMBOL}[0-9A-Za-z]?${MARKS}$`);
const STARTS_WITH_SYMBOL_RUN = new RegExp(`^[0-9A-Za-z]?${SYMBOL}`);
// 末尾の1文字と、それに付く印。隣の要素の末尾が `café`(分解した é)でも、印だけを見て外さないため。
const LAST_CHARACTER = new RegExp(`[\\s\\S]${MARKS}$`);
// 前の要素の末尾から見る文字数。印の多い文字でも収まり、長い文の全体は読まない数にする。
const BEFORE_TAIL_LENGTH = 8;

// 英数字と日本語の間の空白の範囲を、`text` の中の位置で返す。
// 前後の要素の文字も含めて探し、`text` の外にはみ出す分は切り詰める。`atEdge` は、前後の要素をまたぐ範囲であること。
function latinJapaneseSpaces(
  text: string,
  edges: PhraseEdges,
): { start: number; end: number; atEdge: boolean }[] {
  const beforeEdge = (edges.before ?? "").slice(-BEFORE_TAIL_LENGTH);
  const afterEdge = (edges.after ?? "").slice(0, 2);
  const before =
    !edges.beforeKeptAsIs && ENDS_WITH_SYMBOL_RUN.test(beforeEdge)
      ? ""
      : (LAST_CHARACTER.exec(beforeEdge)?.[0] ?? "");
  const after =
    !edges.afterKeptAsIs && STARTS_WITH_SYMBOL_RUN.test(afterEdge)
      ? ""
      : afterEdge.slice(0, 1);
  const context = `${before}${text}${after}`;
  return [LATIN_THEN_JAPANESE, JAPANESE_THEN_LATIN]
    .flatMap((pattern) => [...context.matchAll(pattern)])
    .map((match) => {
      const start = match.index - before.length;
      const end = start + match[0].length;
      return {
        start: Math.max(0, start),
        end: Math.min(text.length, end),
        atEdge: start < 0 || end > text.length,
      };
    });
}

// `at` から続く印を飛ばした位置を返す。文字と、それに付く印の間で区切らないため。
// サロゲートペアの途中なら、その後ろから見る。2つの符号を分けると、文字が化けるため。
function skipMarks(text: string, at: number): number {
  let next = /[\udc00-\udfff]/.test(text.charAt(at)) ? at + 1 : at;
  while (IS_MARK.test(text.charAt(next))) next += 1;
  return next;
}

// 切らない並び(記号を含む並び、中黒の区切り、名前と数)の、内側の位置(並びの先頭と末尾を除く)を返す。
function insideRuns(text: string): Set<number> {
  const inside = new Set<number>();
  for (const match of [
    ...[...text.matchAll(ASCII_RUN)].filter(([run]) => HAS_SYMBOL.test(run)),
    ...text.matchAll(SEPARATOR_THEN_CHARACTER),
    ...text.matchAll(COLON_THEN_NUMBER),
  ]) {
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
 * 中黒の区切りとその後の1文字、名前と数の間のコロンの前後の切れ目も、つなぎ直す。
 * 前後の要素をまたぐ、英数字と日本語の間の空白(`` `code` を`` の空白など)の中の切れ目も、つなぎ直す。
 * モデルは、文の端の空白を1つの文節にすることがあり(`設定は ` は `設定は` と ` `)、そのままでは包めないため。
 *
 * @param text 分ける文。
 * @param edges 前後の要素の文字。省くと、前後に何もないものとして扱う。
 * @returns 文節の並び。つなげると元の文に戻る。空文字なら空の並び。
 */
export function splitPhrases(
  text: string,
  edges: PhraseEdges = {},
): readonly string[] {
  if (text === "") return [];
  const inside = insideRuns(text);
  for (const { start, end, atEdge } of latinJapaneseSpaces(text, edges)) {
    if (!atEdge) continue;
    for (let at = start + 1; at < end; at++) inside.add(at);
  }
  // モデルの切れ目のうち、切らない並びと、要素をまたぐ空白の内側にないものだけで切る。
  const cuts: number[] = [];
  let at = 0;
  for (const phrase of parser.parse(text)) {
    if (at > 0 && !inside.has(at)) cuts.push(at);
    at += phrase.length;
  }
  const ends = [...cuts, text.length];
  const phrases = [0, ...cuts].map((start, index) =>
    text.slice(start, ends[index]),
  );
  // ASCII の閉じかっこで始まる文節は、前の文節につなげる。行の頭に、閉じかっこと句点だけを残さないため。
  return phrases.reduce<string[]>((joined, phrase) => {
    if (joined.length > 0 && STARTS_WITH_CLOSING_BRACKET.test(phrase)) {
      joined[joined.length - 1] += phrase;
    } else {
      joined.push(phrase);
    }
    return joined;
  }, []);
}

// 改行してよい空白で始まる文節。改行しない空白(NBSP)と、全角の空白は含めない。
const STARTS_WITH_BREAKABLE_SPACE = /^[ \t\n\r\f]/;

/**
 * 文節の前に、改行の切れ目(`<wbr>`)を置くかどうかを返す。`Phrases` と Markdown の本文で使う。
 *
 * 空白で始まる文節の前には置かない。空白で改行できるので、切れ目がなくても、改行してよい場所は減らない。
 * 置くと、Chrome がページごと落ちることがある。`text-wrap` が `pretty` か `balance` の段落で、
 * nowrap の要素、`<wbr>`、空白、nowrap の要素の順に並び、幅が合ったときに起きる(Chrome 159 と Chromium 160 で確かめた)。
 *
 * 見直す時期: この並びで Chrome が落ちなくなったとき。
 * 確認方法: `e2e/phrase-breaks.e2e.ts` の文を、この関数が常に true を返す形で流す。
 *
 * @param phrase 切れ目の後に来る文節。
 */
export function needsBreakMark(phrase: string): boolean {
  return !STARTS_WITH_BREAKABLE_SPACE.test(phrase);
}

// パスの中の `/` の後。続く文字が、`/` 以外の ASCII のときだけ当たる(`src/ を` の空白の前や、`//` の間では切らない)。
const AFTER_PATH_SLASH = /(?<=\/)(?=[!-.0-~])/;

/**
 * 文節を、パスの中の `/` の後でも分ける。ファイルのパスを含む文を、区切りの途中ではなく `/` の後で折り返すために使う。
 *
 * ほかの文では使わない。`owner/name` や URL は、途中で折らずに次の行へ送るため(`splitKeptTogether`)。
 *
 * @param phrases 文節の並び(`splitPhrases` の結果)。
 * @returns 分けた文節の並び。つなげると元の文に戻る。
 */
export function breakAfterPathSlashes(
  phrases: readonly string[],
): readonly string[] {
  return phrases.flatMap((phrase) => phrase.split(AFTER_PATH_SLASH));
}

// ハイフンの後。末尾では切らない。
// 並んだハイフンの間でも切る。WebKit は、`--flag` の2つのハイフンの間で改行したため。
const AFTER_HYPHEN = /(?<=-)(?=[\s\S])/;

/**
 * 名前を、ハイフンごとに、その後で分ける。分けた後ろの片の前に WORD JOINER を置き、ハイフンの後で改行させないために使う(`PathText`)。
 *
 * ブラウザは、ハイフンの後を改行してよい場所とみなす。コードの字体の名前とパスは、途中で折らないため。
 *
 * @param text 名前か、パスの `/` で区切った1つの片。
 * @returns 分けた片の並び。つなげると元の文に戻る。
 */
export function splitAfterHyphens(text: string): readonly string[] {
  return text.split(AFTER_HYPHEN);
}

/** 文節の中の部分。`keepTogether` の部分は、途中で改行させない。 */
export type PhrasePart = {
  readonly text: string;
  readonly keepTogether: boolean;
};

// 行の中の要素(inline)のまま、中だけ改行させない。前後の文字との間の改行は、包む前と変わらない。
// 行の中の要素なので、リンクの下線もそのまま引かれ、`line-clamp` の行の数え方も変わらない。
const KEEP_TOGETHER_CLASS = "whitespace-nowrap";
// 前に WORD JOINER(U+2060)の疑似要素を置く(index.css)。
const KEEP_WITH_PREVIOUS_CLASS = "keep-with-previous";

/**
 * 途中で改行させない部分(`splitKeptTogether` の `keepTogether` の部分)を包む要素の class を返す。`Phrases` と Markdown の本文で使う。
 *
 * @param text 包む部分の文字。
 * @returns 空白で区切った class。
 */
export function keepTogetherClassName(text: string): string {
  // Chrome は `text-wrap: pretty` の段落で、空白で始まる nowrap の要素の前で改行することがある(`` `code` を`` の「を」が行の頭に来る)。
  // WORD JOINER は、その前での改行を禁じる。空白の前は、もともと改行してよい位置ではないので、ほかの改行の位置は減らない。
  // 疑似要素の文字なので、写した文字列には入らない。
  return text.startsWith(" ")
    ? `${KEEP_TOGETHER_CLASS} ${KEEP_WITH_PREVIOUS_CLASS}`
    : KEEP_TOGETHER_CLASS;
}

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
 * 全角の開きかっこと、その後の英数字1文字の間でも、改行しない(行の終わりに開きかっこだけが残らないため)。
 * 中黒の区切りと、その後の1文字の間でも、改行しない(行の終わりに区切りだけが残らないため)。
 * 名前と数の間のコロンの前後でも、改行しない(「失敗: 2件」の「2件」だけが行の頭に来ないため)。
 * 空白と、その両隣の1文字ずつを包む。英数字の語を丸ごと包まないので、1行に収まらない長い語も折り返せる。
 * 文節の先頭や末尾の空白は、両隣の片方が文節の外にあるので包まず、そこで改行できる。
 * 12文字を超える密な並び(`----…` や `a/b/c/…`)は、12文字ごとに包まない文字を1つ残し、そこで折り返せるようにする。
 * 包んだ部分の境目では、Safari が文字の詰め(カーニング)を切るので、幅がわずかに変わる(英小文字で 1px 未満)。
 * 並びをまるごと1つの要素で包むと、長い URL を折り返せないので、こちらを選ぶ。
 *
 * Markdown の本文では、前後の要素の文字を `edges` に渡す。リンクや強調、`code` など、行の中の要素の端の空白も、同じ決まりで包むため。
 *
 * @param phrase 分ける文節(`splitPhrases` の1つ)。
 * @param edges 前後の要素の文字。最初の文節には `before` を、最後の文節には `after` を渡す。省くと、前後に何もないものとして扱う。
 * @returns 部分の並び。つなげると元の文節に戻る。空文字なら空の並び。
 */
export function splitKeptTogether(
  phrase: string,
  edges: PhraseEdges = {},
): readonly PhrasePart[] {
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
  // 記号の連なりの範囲は、末尾の文字に付く印まで延ばす(`a/b́` の `́` を外に残さない)。
  const found = [
    ...[...phrase.matchAll(AROUND_SYMBOLS)].map((match) => ({
      start: match.index,
      end: skipMarks(phrase, match.index + match[0].length),
    })),
    ...[...phrase.matchAll(OPENING_BRACKET_THEN_LATIN)].map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
    })),
    ...[...phrase.matchAll(OPENING_ASCII_BRACKET_THEN_CHARACTER)].map(
      (match) => ({
        start: match.index,
        end: match.index + match[0].length,
      }),
    ),
    ...[...phrase.matchAll(CLOSING_BRACKETS_THEN_PUNCTUATION)].map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
    })),
    ...[SEPARATOR_THEN_CHARACTER, COLON_THEN_NUMBER]
      .flatMap((pattern) => [...phrase.matchAll(pattern)])
      .map((match) => ({
        start: match.index,
        end: match.index + match[0].length,
      })),
    ...latinJapaneseSpaces(phrase, edges),
  ].sort((a, b) => a.start - b.start);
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
    // 区切る位置と、包まずに残す1文字は、付いている印ごと扱う。
    let from = start;
    while (end - from > MAX_KEPT_LENGTH) {
      const cut = skipMarks(phrase, from + MAX_KEPT_LENGTH);
      const next = Math.min(end, skipMarks(phrase, cut + 1));
      parts.push({ text: phrase.slice(from, cut), keepTogether: true });
      pushLoose(phrase.slice(cut, next));
      from = next;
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
