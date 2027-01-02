import type { CodexLoginState } from "@/server/domain/codex-login-state";

/** ファクトリー専用のフォルダにある、codex のログインの状態。 */
export interface CodexLogin {
  /**
   * codex のログインの状態を読む。
   *
   * 例外は投げない。
   *
   * @param timeoutMs 読むのを諦めるミリ秒。省くと、実装の既定の長さ。画面の応答のように、待てる長さが決まっているときに渡す。
   * @returns 状態。期限は、codex が自分で延ばすので、答えない。
   */
  check(timeoutMs?: number): Promise<CodexLoginState>;
  /**
   * 利用者がログインするために、端末で流すコマンドを返す。
   *
   * @returns ファクトリー専用のフォルダを指す、シェルにそのまま貼れる1行。
   */
  loginCommand(): string;
}
