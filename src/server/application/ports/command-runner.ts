/** コマンドを流した結果。 */
type CommandResult = {
  /** 0 で終わったか。時間切れは失敗とする。 */
  readonly ok: boolean;
  /** 標準出力と標準エラーの末尾。エージェントに直させるときと、失敗の詳細に使う。 */
  readonly output: string;
};

/** リポジトリの `setup` と `checks` のコマンドを、worktree の中で流す。 */
export interface CommandRunner {
  /**
   * シェルのコマンドを1つ流す。
   *
   * 例外は投げない。
   *
   * @param cwd コマンドを流すフォルダの絶対パス。
   * @param command シェルに渡すコマンドの文字列。
   * @param timeoutMs 諦めるまでのミリ秒。
   * @param signal 止める合図。合図が出たら、コマンドをプロセスグループごと止め、失敗として返す。
   * @returns 成功したかと、出力の末尾。
   */
  run(
    cwd: string,
    command: string,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<CommandResult>;
}
