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
}
