import { oneLine } from "@/server/domain/report-text";

/** エージェントが作った、人が選んで答える問い。どの文も、信頼しない文である。 */
export type AskedQuestion = {
  readonly text: string;
  readonly options: readonly string[];
  /** 勧める選択肢の番号。1から数える。勧めがなければ null。 */
  readonly recommended: number | null;
  /** 勧める理由。勧めがなければ、勧められない理由。 */
  readonly reason: string;
};

/** 問いの、件数と長さ(コードポイントの数)の上限。長い文を許すと、元の文と同じ読みにくさに戻る。 */
export const QUESTION_SIZES = {
  text: 60,
  options: 4,
  option: 40,
  reason: 120,
} as const;

/**
 * エージェントが書いた1行の欄を整える。見えない文字を除き、改行と続く空白を1つの空白にする。
 *
 * @param text エージェントが書いた文。
 */
export function lineOf(text: string): string {
  return oneLine(text, Number.POSITIVE_INFINITY, { truncated: false });
}

/**
 * エージェントが書いた、人が文として読む1行の欄を整える。`lineOf` に加えて、コードの印のバッククォートも除く。
 *
 * 画面は、文の中のコマンドとファイルの名前も、ほかの字と同じ書体で出す。印だけが残ると、読みにくいためである。
 *
 * @param text エージェントが書いた文。
 */
export function plainLineOf(text: string): string {
  return lineOf(text.replaceAll("`", ""));
}

/**
 * エージェントが書いた、文の並びを整える。1つずつ `plainLineOf` を通し、空になったものを落とす。
 *
 * @param texts エージェントが書いた文の並び。
 * @returns 空でない文の並び。1つも残らなければ、空の並び。
 */
export function plainLinesOf(texts: readonly string[]): readonly string[] {
  return texts.map(plainLineOf).filter((text) => text !== "");
}

/**
 * エージェントが作った問いを、画面に出せる形に整える。
 *
 * 空の選択肢があれば、番号がずれるので、選択肢ごと落として、文で答えてもらう。ない選択肢を勧めていれば、勧めを外す。
 *
 * @param question 形と長さを確かめた問い。
 * @returns 整えた問い。問いの文が空なら undefined。
 */
export function readQuestion({
  text,
  options,
  recommended,
  reason,
}: AskedQuestion): AskedQuestion | undefined {
  const asked = plainLineOf(text);
  if (asked === "") return undefined;
  const choices = options.map(plainLineOf);
  const kept = choices.includes("") ? [] : choices;
  return {
    text: asked,
    options: kept,
    recommended:
      recommended !== null && kept[recommended - 1] !== undefined
        ? recommended
        : null,
    reason: plainLineOf(reason),
  };
}
