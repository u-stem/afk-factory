// ふだんの文は、日本語の組み方の決まり(JIS X 4051 と、W3C の「日本語組版処理の要件」)のとおり、言葉の途中でも折り返す。
// 句読点やかっこを行の頭と終わりに置かないことは、ブラウザに任せる。
// ここは、ブラウザに任せると途中で折れる、離してはいけない並びだけを見つける。

// ASCII の記号。
const SYMBOL = "[!-/:-@[-`{-~]";
// 記号の連なりと、その両隣の英数字。URL、`owner/name`、`1.5`、`12:30` など。
// ブラウザは、`/` や `-` の後で改行する(Unicode の改行の規則)。
const AROUND_SYMBOLS = new RegExp(
  `[0-9A-Za-z]?(?:${SYMBOL}[0-9A-Za-z]?)+`,
  "g",
);
// 前の文字に付く印(合成用の発音記号、合成用の濁点と半濁点、異体字セレクタ)。
// まとめる部分の端で、文字と印を別々にしないため。
const MARK = "[\\u0300-\\u036f\\u3099\\u309a\\ufe00-\\ufe0f]";
const IS_MARK = new RegExp(MARK);
const MARKS = `${MARK}*`;
// 数の最後の1桁と、その後の単位。「12」と「件」を、別の行に分けないため。
// 片仮名の単位は、続く片仮名までをまとめる(「12ファイル」「100ミリ秒」)。ほかの2文字以上の単位は、並べたものだけをまとめる。
// 数字どうしの間は、もともと改行されないので、桁のすべてはまとめない。長い数字の並びで、位置ごとに読み直して遅くなるのも防ぐ。
const NUMBER_WITH_COUNTER =
  /[0-9](?:[かヵヶ][月所国]|[年週日時分秒]間|[日回番件行つ]目|種類|項目|文字|段階|[ァ-ヶー]{1,8}秒?|[ぁ-ん\u4e00-\u9fff])/g;
// 全角の開きかっこと、その後の英数字1文字(付いている印を含む)。
// ブラウザ(WebKit)は、開きかっこの後ろ、英数字の前で改行することがあり、行の終わりに開きかっこだけが残るため。
const OPENING_BRACKET_THEN_LATIN = new RegExp(
  `[（「『【〔［｛〈《][0-9A-Za-z]${MARKS}`,
  "g",
);
// 中黒の区切りと、その後の空白と、後ろの1文字(付いている印を含む)。
// 区切りだけが行の終わりに残らず、続く語と一緒に次の行へ移るため。
// 1文字は、絵文字などの2つの符号の組(サロゲートペア)も1文字と数える(`u`)。組を途中で分けると、文字が化けるため。
const SEPARATOR_THEN_CHARACTER = new RegExp(`· [^\\s]${MARKS}`, "gu");
const KEPT = [
  AROUND_SYMBOLS,
  NUMBER_WITH_COUNTER,
  OPENING_BRACKET_THEN_LATIN,
  SEPARATOR_THEN_CHARACTER,
];
// 途中で改行させない部分の、最長の文字数。`----…` や `a/b/c/…` のような長く密な並びを
// 1つの部分にすると、どこでも折り返せず、枠からはみ出すため。
// 15px の文字で 120px の枠に収まる長さにする。16文字の `a/b/c/d/e/f/g/h/` は、Chrome で 120px を超えた。
const MAX_KEPT_LENGTH = 12;

/** 文の中の部分。`keepTogether` の部分は、途中で改行させない。 */
export type TextPart = {
  readonly text: string;
  readonly keepTogether: boolean;
};

// `at` から続く印を飛ばした位置を返す。文字と、それに付く印の間で区切らないため。
// サロゲートペアの途中なら、その後ろから見る。2つの符号を分けると、文字が化けるため。
function skipMarks(text: string, at: number): number {
  let next = /[\udc00-\udfff]/.test(text.charAt(at)) ? at + 1 : at;
  while (IS_MARK.test(text.charAt(next))) next += 1;
  return next;
}

type Stretch = { readonly start: number; readonly end: number };

// 離さない範囲。重なるか、すき間なく続く範囲は、1つにつなぐ。末尾の文字に付く印まで延ばす(`a/b́` の `́` を外に残さない)。
function keptStretches(text: string): readonly Stretch[] {
  const found = KEPT.flatMap((pattern) => [...text.matchAll(pattern)])
    .map((match) => ({
      start: match.index,
      end: skipMarks(text, match.index + match[0].length),
    }))
    .toSorted((a, b) => a.start - b.start);
  const joined: Stretch[] = [];
  for (const { start, end } of found) {
    const last = joined.at(-1);
    if (last !== undefined && start <= last.end) {
      joined[joined.length - 1] = {
        start: last.start,
        end: Math.max(last.end, end),
      };
    } else {
      joined.push({ start, end });
    }
  }
  return joined;
}

/**
 * 文を、途中で改行させない部分と、それ以外に分ける。
 *
 * 途中で改行させないのは、URL やパスの記号の前後、数と単位、全角の開きかっこと英数字、中黒の区切りと次の文字である。
 * 英単語の途中では、もともと改行されないので、まとめない。1行に収まらないほど長い URL だけが、`overflow-wrap: anywhere` でそこから折り返す。
 * 12文字を超える密な並び(`----…` や `a/b/c/…`)は、12文字ごとにまとめない文字を1つ残し、そこで折り返せるようにする。
 * まとめた部分の境目では、Safari が文字の詰め(カーニング)を切るので、幅がわずかに変わる(英小文字で 1px 未満)。
 *
 * @param text 分ける文。
 * @returns 部分の並び。つなげると元の文に戻る。空文字なら空の並び。
 */
export function splitKeptParts(text: string): readonly TextPart[] {
  const parts: TextPart[] = [];
  // まとめない文字は、前のまとめない部分につなげる。
  const pushLoose = (loose: string) => {
    if (loose === "") return;
    const last = parts.at(-1);
    if (last?.keepTogether === false)
      parts[parts.length - 1] = { ...last, text: last.text + loose };
    else parts.push({ text: loose, keepTogether: false });
  };
  let rest = 0;
  for (const { start, end } of keptStretches(text)) {
    pushLoose(text.slice(rest, start));
    // 最長の文字数を超えるときだけ、超える手前で1文字をまとめずに残し、そこで折り返せるようにする。
    // まとめた部分どうしを接して並べると、Safari は、1行に収まらなくてもその境目で折り返さないため。
    // 区切る位置と、残す1文字は、付いている印ごと扱う。
    let from = start;
    while (end - from > MAX_KEPT_LENGTH) {
      const cut = skipMarks(text, from + MAX_KEPT_LENGTH);
      const next = Math.min(end, skipMarks(text, cut + 1));
      parts.push({ text: text.slice(from, cut), keepTogether: true });
      pushLoose(text.slice(cut, next));
      from = next;
    }
    // 1文字だけなら、中に改行の位置がない。
    const tail = text.slice(from, end);
    if (tail.length < 2) pushLoose(tail);
    else parts.push({ text: tail, keepTogether: true });
    rest = end;
  }
  pushLoose(text.slice(rest));
  return parts;
}

// パスの中の `/` の後。続く文字が、`/` 以外の ASCII のときだけ当たる(`src/ を` の空白の前や、`//` の間では切らない)。
const AFTER_PATH_SLASH = /(?<=\/)(?=[!-.0-~])/;

/**
 * 文を、パスの中の `/` の後で分ける。ファイルのパスを含む文を、区切りの途中ではなく `/` の後で折り返すために使う。
 *
 * ほかの文では使わない。`owner/name` や URL は、途中で折らずに次の行へ送るため(`splitKeptParts`)。
 *
 * @param text パスを含む文。
 * @returns 分けた文の並び。つなげると元の文に戻る。
 */
export function breakAfterPathSlashes(text: string): readonly string[] {
  return text.split(AFTER_PATH_SLASH);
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
