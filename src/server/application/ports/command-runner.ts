import type { RunPlace } from "@/server/domain/run-place";

/** コマンドを流した結果。 */
type CommandResult = {
  /** 0 で終わったか。時間切れは失敗とする。 */
  readonly ok: boolean;
  /** 標準出力と標準エラーの末尾。エージェントに直させるときと、失敗の詳細に使う。 */
  readonly output: string;
  /** 制限時間で止めたか。合図で止めたときと、終わったときは、ないか偽である。 */
  readonly timedOut?: boolean;
  /** VM を使えなかったか、VM がコマンドを終わりまで動かせなかったか。コマンド自身の失敗ではない。ないか偽なら、そうではない。 */
  readonly sandboxFailed?: boolean;
};

/** リポジトリの `setup` と `checks` と `mutation` と `recording` のコマンドを、worktree の中で流す。 */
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
   * @param options `place` は動かす場所。VM が使えないときも、Mac では動かさず、失敗として返す。
   *   `env` は足す環境変数。同じ名前は、上書きする。省くと、足さない。
   * @returns 成功したかと、出力の末尾と、時間切れか、VM の失敗か。
   */
  run(
    cwd: string,
    command: string,
    timeoutMs: number,
    signal: AbortSignal,
    options: {
      readonly place: RunPlace;
      readonly env?: Readonly<Record<string, string>> | undefined;
    },
  ): Promise<CommandResult>;
}
