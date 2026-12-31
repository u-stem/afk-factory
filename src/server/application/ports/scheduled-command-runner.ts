import type { ConfinedPaths } from "@/server/domain/run-place";

/**
 * コマンドを流した結果。
 *
 * `timed_out` は、時間の上限か、止める合図で止めたこと。`no_gh_login` は、渡すはずの gh のログインを読めず、流さなかったこと。
 */
export type ScheduledCommandResult =
  | {
      readonly kind: "exited";
      readonly exitCode: number;
      readonly stdout: string;
      readonly stderr: string;
    }
  | { readonly kind: "timed_out" }
  | { readonly kind: "not_started" }
  | { readonly kind: "no_gh_login" };

/** 点検のコマンドと、その前の `setup` を流す。 */
export interface ScheduledCommandRunner {
  /**
   * シェルのコマンドを1つ流す。終わったら、残った子のプロセスも止める。
   *
   * 囲いの中のコマンドに貸した gh のログインを、終わった後に消せなかったときだけ、例外を投げる。
   *
   * @param cwd コマンドを流すフォルダの絶対パス。
   * @param command シェルに渡すコマンドの文字列。
   * @param options `timeoutMs` は、諦めるまでのミリ秒。`signal` は、止める合図。
   *   `passGhLogin` が真なら、利用者の gh のログインを渡す。人が選んだ登録のコマンドにだけ、真にする。
   *   `confined` は、コマンドを囲いの中で流すときの、使ってよい場所。囲わずに流すなら null。
   */
  run(
    cwd: string,
    command: string,
    options: {
      readonly timeoutMs: number;
      readonly signal: AbortSignal;
      readonly passGhLogin: boolean;
      readonly confined: ConfinedPaths | null;
    },
  ): Promise<ScheduledCommandResult>;
}
