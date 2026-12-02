import { loadDefaultJapaneseParser } from "budoux";

// モデルの読み込みは1度だけにする。
// 入口は linkedom を読むが、ブラウザ向けのバンドルでは、パッケージの browser の指定で外れる。
const parser = loadDefaultJapaneseParser();

/**
 * 日本語の文を、改行してよい切れ目(文節)で分ける。
 *
 * Safari には `word-break: auto-phrase` がないので、BudouX の日本語のモデルで分ける。
 *
 * @param text 分ける文。
 * @returns 文節の並び。つなげると元の文に戻る。空文字なら空の並び。
 */
export function splitPhrases(text: string): readonly string[] {
  return parser.parse(text);
}
