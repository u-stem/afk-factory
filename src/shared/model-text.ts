/** モデルの前に書く、見出し。 */
const MODEL_LABEL = "モデル";

/** 頼んだモデルと違う系統のモデルだけが動いた起動があるときに、モデルの名前の後ろに足す印。 */
const MODEL_MISMATCH_MARK = "（指定と違うモデル）";

/**
 * 実行の起動で動いたモデルを、画面と `afktory show` が同じ書き方で出す(`モデル claude-sonnet-5-5、claude-haiku-5-5`)。effort と並べる文は `modelAndEffortText` が作る。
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
