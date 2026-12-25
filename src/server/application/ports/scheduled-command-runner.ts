/** コマンドを流した結果。`timed_out` は、時間の上限か、止める合図で止めたこと。 */
type ScheduledCommandResult =
  | {
      readonly kind: "exited";
      readonly exitCode: number;
      readonly stdout: string;
      readonly stderr: string;
    }
  | { readonly kind: "timed_out" }
  | { readonly kind: "not_started" };

/** 定期の確認のコマンドと、その前の `setup` を流す。 */
export interface ScheduledCommandRunner {
  /**
   * シェルのコマンドを1つ流す。終わったら、残った子のプロセスも止める。
   *
   * 例外は投げない。
   *
   * @param cwd コマンドを流すフォルダの絶対パス。
   * @param command シェルに渡すコマンドの文字列。
   * @param options `timeoutMs` は、諦めるまでのミリ秒。`signal` は、止める合図。
   *   `passGhLogin` が真なら、利用者の gh のログインを渡す。人が選んだ登録のコマンドにだけ、真にする。
   */
  run(
    cwd: string,
    command: string,
    options: {
      readonly timeoutMs: number;
      readonly signal: AbortSignal;
      readonly passGhLogin: boolean;
    },
  ): Promise<ScheduledCommandResult>;
}
