// 何も聞いていないときの、質問の例。見ている画面で変える。

// タスクの詳細の画面。後ろには、タブの名前が続く。
const ITEM_PATH = /^\/items\/[^/]+(?:\/|$)/;

const ITEM_QUESTIONS = [
  "このタスクは、今どうなっていますか？",
  "次に何をすればいいですか？",
] as const;

const GENERAL_QUESTIONS = [
  "今、私がすることはありますか？",
  "なぜ作業が始まらないのですか？",
] as const;

/**
 * 見ている画面に合う、質問の例を返す。
 *
 * @param path 見ている画面のパス。
 */
export function suggestedQuestions(path: string): readonly string[] {
  return ITEM_PATH.test(path) ? ITEM_QUESTIONS : GENERAL_QUESTIONS;
}
