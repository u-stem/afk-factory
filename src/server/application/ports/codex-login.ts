/** ファクトリー専用のフォルダにある、codex のログインの状態。 */
export interface CodexLogin {
  /**
   * codex にログインしているかを確かめる。
   *
   * 例外は投げない。codex を動かせないか、時間内に終わらなければ、ログインしていないとみなす。
   *
   * @returns ログインしていれば true。期限は、codex が自分で延ばすので、答えない。
   */
  check(): Promise<boolean>;
  /**
   * 利用者がログインするために、端末で流すコマンドを返す。
   *
   * @returns ファクトリー専用のフォルダを指す、シェルにそのまま貼れる1行。
   */
  loginCommand(): string;
}
