/**
 * 数と助数詞の間と、助数詞の付く数の前に、空白を置いた書き方を見つける。
 *
 * 決まりの本文は `docs/development/writing.md` の「数と助数詞は続けて書く」にある。
 * 読む文書とソースと、除くものは `digit-unit-spacing.medium.test.ts` にある。
 */

// 数に付く助数詞と単位。値としての数(「1 で止まる」)は、助数詞が続かないので数えない。
// 数に続く語の頭が合えば当たるので、「2分割」のような語も数える。
// 助数詞が、別の語の頭にもなるものは、その語を除く(「1 通知」「1 列挙」「0 時点」は、数と助数詞ではない)。
const COUNTERS = [
  "時間",
  "時(?!点|代|期|刻)",
  "日",
  "回",
  "分",
  "件",
  "秒",
  "ミリ秒",
  "週",
  "文字",
  "字",
  "行",
  "個",
  "つ",
  "枚",
  "段",
  "本",
  "倍",
  "人",
  "語",
  "桁",
  "点",
  "か所",
  "種類",
  "番目",
  "米ドル",
  "ドル",
  "円",
  "バイト",
  "ファイル",
  "フレーム",
  "進(?!行|捗|む|め|化|歩)",
  "万",
  "ポイント",
  "文",
  "年",
  "月",
  "割",
  "組",
  "度",
  "列(?!挙|車)",
  "版",
  "台",
  "通(?!知|常|信|り)",
  "位(?!置)",
  "項目",
  "ページ",
  "層",
];

// 年と月。日付(「が 12月7日 に」)は、前後に空白を置いて読みやすくする文言がある。
// そのため、この2つが付く数の前の空白は、確かめない。数との間の空白は確かめる。
const DATE_COUNTERS: ReadonlySet<string> = new Set(["年", "月"]);

// 数の前の空白を探すとき、空白の前にあるもの。和文の字と、コードの補間の終わりの `}`(補間の後ろに補間の数を続けるとき)。
// 英字の後ろの空白(「PR 3件」)は、決まりの外なので含めない。
const BEFORE_SPACE = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々}]`;

// 数。位取りの `,` と小数点を含む。コードの補間(`${count}`と、JSX の `{count}`)も数とみなす。
// JSDoc の `@throws {CliError} 回がない…` の型は、数ではないので除く。
const NUMBER = String.raw`(?:[0-9]+(?:[.,][0-9]+)*|(?<!@throws )\$?\{[^}]*\})`;

// 和文の字と空白、数、空白、助数詞。前の空白と数の後ろの空白は、あれば当たる。
// 助数詞は先読みにする。助数詞の付いた数が続くとき、助数詞の最後の字を、次の数の前の字として使うため。
const PATTERN = new RegExp(
  `(?<before>${BEFORE_SPACE} )?(?<number>${NUMBER})(?<between> ?)(?=(?<counter>${COUNTERS.join("|")}))`,
  "gu",
);

/** 空白を置いた場所。 */
export type SpacingViolation = {
  /** 1 から数えた行番号。 */
  readonly line: number;
  /** 1 から数えた桁。UTF-16 の単位で数える。 */
  readonly column: number;
  /** 当たった範囲。前の空白があれば、その前の字から始まり、助数詞で終わる。 */
  readonly text: string;
};

/**
 * 数と助数詞の間と、助数詞の付く数の前に、空白がある場所を返す。
 *
 * 英字の後ろの空白(「PR 3件」)は、決まりの外なので返さない。
 * 助数詞が続かない数(値としての数)も返さない。
 * 年と月が付く数(日付)の前の空白も返さない。
 *
 * @param text 検査する文字列。行ごとに読む。
 * @returns 見つけた場所。行と桁の順。
 */
export function digitUnitViolations(text: string): SpacingViolation[] {
  return text.split("\n").flatMap((raw, index) =>
    Array.from(raw.matchAll(PATTERN)).flatMap((match) => {
      const counter = match.groups?.counter ?? "";
      const spaced =
        (match.groups?.before !== undefined && !DATE_COUNTERS.has(counter)) ||
        match.groups?.between === " ";
      return spaced
        ? [
            {
              line: index + 1,
              column: (match.index ?? 0) + 1,
              text: match[0] + counter,
            },
          ]
        : [];
    }),
  );
}
