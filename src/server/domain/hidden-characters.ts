/** 描いても見えない文字の、続いた並び1つ。`index` は、UTF-16 の単位で数えた位置である。 */
export type HiddenCharacterRun = {
  readonly index: number;
  readonly text: string;
};

// 1つ目の選択肢は、正しい絵文字の並びである。中の見えない文字(U+200D、U+FE0F など)は、絵文字の見た目を決めるので、隠れた文字に数えない。
// 記号を文字の見た目にする U+FE0E も、同じに扱う。先に書くのは、記号だけが絵文字として合い、U+FE0E が残るのを防ぐため。
// 2つ目の選択肢は、見えない文字の並びである。
// - `Cc`: 制御文字。タブ、LF、CRLF は除く。単独の CR は、JavaScript では改行として働き、コメントの後ろにコードを隠せる
// - `Cf`: 向きを変える文字、幅のない文字、タグ文字など
// - `Zl` と `Zp`: 行と段落の区切り。JavaScript では、改行として働く
// - `Default_Ignorable_Code_Point`: 異体字選択子、ハングルの埋め字など、描画で無視される文字
// - U+2800、U+FFFC、U+FA2E、U+FA2F: 描くと空白に見える文字。選んだ理由は、画面の `command-parts.ts` にある
const EMOJI_OR_HIDDEN =
  /(\p{Extended_Pictographic}\uFE0E|\p{RGI_Emoji})|(?:(?![\t\n]|\r\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\uFFFC\uFA2E\uFA2F])+/gv;

// 1つの印に書く文字の数。何千文字も続く並びを全部書くと、読む文が何倍にもふくらむため、残りは数だけを書く。
const LISTED_MAX = 4;

/**
 * 描いても見えない文字を、続いた並びごとに探す。
 *
 * コードや文を、読む人から隠すために使われる文字である(GlassWorm、Trojan Source)。
 * 正しい絵文字の並びの中にあるものは、返さない。絵文字の後ろに余分に付いたものは返す。
 *
 * `stripInvisibleCharacters`(`untrusted-text.ts`)は、絵文字の中のものも除く。
 * こちらは、ありふれた絵文字を知らせて、本当に隠れた文字を埋もれさせないように、除外している。
 *
 * @param text 調べる文。
 * @returns 見つけた並び。文の中の順に並ぶ。
 */
export function hiddenCharacterRuns(
  text: string,
): readonly HiddenCharacterRun[] {
  return Array.from(text.matchAll(EMOJI_OR_HIDDEN))
    .filter((match) => match[1] === undefined)
    .map((match) => ({ index: match.index, text: match[0] }));
}

/**
 * 見えない文字の並び1つを、読める印にする。
 *
 * @param run 見えない文字だけの並び。
 * @returns `<hidden U+202E>` の形。長い並びは、始めの4文字だけを書き、残りの数を添える。
 */
export function hiddenCharacterMark(run: string): string {
  const points = Array.from(run, (char) => {
    // 1文字が必ずあるので、`undefined` にはならない。`Number()` は型を絞るために使う。
    const hex = Number(char.codePointAt(0)).toString(16).toUpperCase();
    return `U+${hex.padStart(4, "0")}`;
  });
  const rest = points.length - LISTED_MAX;
  const listed = points.slice(0, LISTED_MAX).join(" ");
  return `<hidden ${listed}${rest > 0 ? ` and ${rest} more` : ""}>`;
}

/**
 * 描いても見えない文字を、読める印に置き換える。
 *
 * コードを読むエージェントに、隠れた文字があることを見せるために使う。
 * 除くと、隠れていたこと自体が伝わらない。
 * 印と同じ形の文が、元からあっても、書き換えない。見分けには `count` を使う。
 *
 * @param text 置き換える文。
 * @returns 置き換えた文と、置き換えた文字の数(コードポイント)。
 */
export function showHiddenCharacters(text: string): {
  readonly text: string;
  readonly count: number;
} {
  return replaceRuns(text, hiddenCharacterMark);
}

// 見えない文字の並びを、`markOf` が返す印に置き換える。
function replaceRuns(text: string, markOf: (run: string) => string) {
  let shown = "";
  let from = 0;
  let count = 0;
  for (const run of hiddenCharacterRuns(text)) {
    shown += text.slice(from, run.index) + markOf(run.text);
    from = run.index + run.text.length;
    count += Array.from(run.text).length;
  }
  return { text: shown + text.slice(from), count };
}

// 印と同じ始まりの文。`literal ` を足した後の形も含める。足した文と、元からその形の文を、同じにしないため。
const LOOKS_LIKE_MARK = /<((?:literal )*)hidden /g;

/**
 * 変更の前と後の文の、描いても見えない文字を、読める印に置き換える。違う文は、置き換えた後も違う文になる。
 *
 * 画面は、置き換えた後の文から差分を作る。違う文が同じ印になると、変わった所が差分から消えるので、`showHiddenCharacters` は使えない。
 * 次の2つだけが、`showHiddenCharacters` の印と違う。
 * - 残りを数だけで書く長い並びには、並びごとに違う番号を添える(`<hidden … and 3 more, #1>`)
 * - 印と同じ形の文が元からあれば、`<literal hidden …>` に替えて、本物の印と分ける
 *
 * どちらの側にも見えない文字がなければ、両方をそのまま返す。
 *
 * @param before 変更の前の文。ない側は null。
 * @param after 変更の後の文。ない側は null。
 * @returns 置き換えた文。ない側は null のまま。`hiddenAfter` は、変更の後の側に、見えない文字があるか。
 */
export function showHiddenCharactersOfSides(
  before: string | null,
  after: string | null,
): {
  readonly before: string | null;
  readonly after: string | null;
  readonly hiddenAfter: boolean;
} {
  const numbers = new Map<string, number>();
  const markOf = (run: string) => {
    const mark = hiddenCharacterMark(run);
    if (Array.from(run).length <= LISTED_MAX) return mark;
    const number = numbers.get(run) ?? numbers.size + 1;
    numbers.set(run, number);
    return `${mark.slice(0, -1)}, #${number}>`;
  };
  const show = (text: string | null) =>
    text === null
      ? { text, count: 0 }
      : replaceRuns(
          text.replace(LOOKS_LIKE_MARK, "<literal $1hidden "),
          markOf,
        );
  const shown = { before: show(before), after: show(after) };
  const hiddenAfter = shown.after.count > 0;
  return shown.before.count === 0 && !hiddenAfter
    ? { before, after, hiddenAfter }
    : { before: shown.before.text, after: shown.after.text, hiddenAfter };
}
