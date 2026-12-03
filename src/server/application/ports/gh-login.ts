/** ファクトリーが PR の作成に使う、利用者の `gh` のログインの状態。 */
export interface GhLogin {
  /**
   * `gh` が github.com にログインしているかを確かめる。
   *
   * 例外は投げない。`gh` を動かせないか、時間までに終わらなければ、ログインしていないとみなす。
   *
   * @returns ログインしていれば true。
   */
  check(): Promise<boolean>;
}
