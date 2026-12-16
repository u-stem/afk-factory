/** モデルの前に書く、見出し。 */
const MODEL_LABEL = "モデル";

/**
 * 実行の起動で動いたモデルを、`afkctl show` が書く(`モデル claude-sonnet-5-5、claude-haiku-5-5`)。
 *
 * 版の書き方(`claudeCodeVersionsText`)と同じ形にする。
 *
 * @param models 動いた順の、モデルの完全な名前。1つ以上。何も動いていないときは、呼ぶ側が、この文を出さない。
 * @returns 見出しの後ろに、名前を「、」でつないだ文字列。
 */
export function modelsText(models: readonly string[]): string {
  return `${MODEL_LABEL} ${models.join("、")}`;
}
