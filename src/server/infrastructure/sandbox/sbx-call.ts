import type { SandboxOutcome } from "@/server/application/ports/run-sandbox";
import { privateTemp } from "@/server/infrastructure/private-temp";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// 1つのコマンドを待つ時間の上限(ミリ秒)。どれも数秒で終わる。合わないものは、呼ぶ側が変える。
const TIMEOUT_MS = 60_000;

// 結果に残す出力の長さ(文字数)。理由は終わりに出るので、末尾を残す。
const OUTPUT_LIMIT = 2000;

// VM の中の Docker のディスク。既定の 10GB は、Supabase の一式のイメージだけで、9割が埋まった。
// 使った分だけ Mac のディスクを使うので、大きめにする。
const DISK_ENV = { DOCKER_SANDBOXES_DOCKER_SIZE: "40g" };

/** `sbx` を呼ぶのに要るもの。 */
export type SbxOptions = {
  /** `sbx` のパスか名前。 */
  readonly command: string;
  /** サーバーの環境(`process.env`)。許した変数だけを子に写す。 */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** あれば、動いている `sbx` を登録し、`stopAll` で止められるようにする。 */
  readonly registry?: ProcessRegistry | undefined;
  /** 1つのコマンドを待つ時間の上限(ミリ秒)。省くと、コマンドごとの上限を使う。画面の読み出しとテストが縮める。 */
  readonly timeoutMs?: number;
};

/** `sbx` が答えなかったか、失敗を答えたこと。 */
export type SbxFailure = Extract<SandboxOutcome, { readonly ok: false }>;

/** `sbx` の答え。 */
export type SbxAnswer =
  { readonly ok: true; readonly stdout: string } | SbxFailure;

/**
 * `sbx` の操作を1つ呼ぶ関数を作る。
 *
 * 作業フォルダは、一時フォルダにする。サーバーを起動したフォルダの設定(`sbx.yaml`)を読ませないため。
 *
 * @param options 呼ぶのに要るもの。
 * @returns 引数の並びを渡して呼ぶ関数。投げない。`limitMs` は、待つ時間の上限を変える。
 *   `untracked` が真なら、`registry` に登録しない。`stopAll` の後にも流せる。
 */
export function createSbxCall(options: SbxOptions) {
  return async (
    args: readonly string[],
    how: { readonly limitMs?: number; readonly untracked?: boolean } = {},
  ): Promise<SbxAnswer> => {
    const timeoutMs = options.timeoutMs ?? how.limitMs ?? TIMEOUT_MS;
    const result = await runCommandResult(
      [options.command, "--no-input", ...args],
      {
        cwd: privateTemp(),
        env: childEnv(options.env, DISK_ENV),
        timeoutMs,
        registry: how.untracked === true ? undefined : options.registry,
      },
    );
    if (result === "not_started") {
      return { ok: false, reason: "not_installed", output: "" };
    }
    if (result === "stopped") {
      const output = `sbx ${args[0]} was stopped, or did not finish within ${timeoutMs} ms`;
      return { ok: false, reason: "timed_out", output };
    }
    if (result.exitCode === 0) return { ok: true, stdout: result.stdout };
    const output = `${result.stdout}${result.stderr}`.slice(-OUTPUT_LIMIT);
    return { ok: false, reason: "refused", output };
  };
}
