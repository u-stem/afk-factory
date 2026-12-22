/**
 * ブラウザのタブを開いた結果。
 *
 * - `opened`: 開いた。直前に開いていて、続けて開かなかったときも同じである
 * - `unavailable`: サーバーが開けない
 * - `unreachable`: サーバーに届かないか、想定外の答えだった
 */
export type OpenSignInResult = "opened" | "unavailable" | "unreachable";

/**
 * `POST /api/sign-in/open` の答えを、結果にする。
 *
 * @param status 応答の状態。答えがなければ undefined。
 */
export function openSignInResult(status: number | undefined): OpenSignInResult {
  if (status === 204 || status === 429) return "opened";
  return status === 501 || status === 503 ? "unavailable" : "unreachable";
}
