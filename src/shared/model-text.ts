/** モデルの前に書く、見出し。 */
const MODEL_LABEL = "モデル";

/** 頼んだモデルと違う系統のモデルだけが動いた起動があるときに、モデルの名前の後ろに足す印。 */
const MODEL_MISMATCH_MARK = "（指定と違うモデル）";

/**
 * 実行の起動で動いたモデルを、`afkctl show` が書く(`モデル claude-sonnet-5-5、claude-haiku-5-5`)。
 *
 * 版の書き方(`claudeCodeVersionsText`)と同じ形にする。
 * 頼んだモデルと違う系統のモデルだけが動いた起動があれば、名前の直後に印を足す。
 *
 * @param models 動いた順の、モデルの完全な名前。1つ以上。何も動いていないときは、呼ぶ側が、この文を出さない。
 * @param mismatch 頼んだモデルと違う系統のモデルだけが動いた起動が、1つでもあるか(`modelMismatch`)。
 * @returns 見出しの後ろに、名前を「、」でつないだ文字列。食い違いがあれば、その直後に印を続ける。
 */
export function modelsText(
  models: readonly string[],
  mismatch: boolean,
): string {
  const text = `${MODEL_LABEL} ${models.join("、")}`;
  return mismatch ? `${text}${MODEL_MISMATCH_MARK}` : text;
}

/** 頼んだモデルと違う系統のモデルだけが動いたときの、画面の1行の文。 */
const MODEL_MISMATCH_SENTENCE = "指定と違うモデルで動きました";

/**
 * 頼んだモデルと違う系統のモデルだけが動いた回に、画面が見出しの下へ出す1行を書く。
 *
 * `afkctl show` の印(`modelsText`)と同じ事実を、画面では、食い違った回だけに文で伝える。
 *
 * @param models 動いた順の、モデルの完全な名前。
 * @returns 「指定と違うモデルで動きました: <名前を「、」でつないだもの>」。名前が1つもなければ、文だけ。
 */
export function modelMismatchText(models: readonly string[]): string {
  return models.length === 0
    ? MODEL_MISMATCH_SENTENCE
    : `${MODEL_MISMATCH_SENTENCE}: ${models.join("、")}`;
}
