import { tmpdir } from "node:os";

import { GH_PINNED_ENV, ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import { EXIT_OK } from "@/server/infrastructure/gh/gh-outcome";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

/**
 * 利用者の gh のログインから、トークンを読む関数を作る。
 *
 * gh の設定とキーチェーンに届かないコマンドへ、人が渡すと決めたときにだけ使う。
 * 読んだ値は、記録にもファイルにも残さない。
 *
 * @param options `command` は gh のパスか名前。`env` はサーバーの環境(`process.env`)。`timeoutMs` は、諦めるまでのミリ秒。
 *   `registry` があれば、動いている間の gh を登録し、`stopAll` で止められるようにする。
 * @returns github.com のトークンを返す関数。読めなければ undefined。例外は投げない。
 */
export function createGhTokenReader(options: {
  readonly command: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly registry?: ProcessRegistry;
}): () => Promise<string | undefined> {
  return async () => {
    const result = await runCommandResult(
      [options.command, "auth", "token", "--hostname", GH_PINNED_ENV.GH_HOST],
      {
        cwd: tmpdir(),
        env: childEnv(options.env, {
          ...ghLoginEnv(options.env),
          ...GH_PINNED_ENV,
        }),
        timeoutMs: options.timeoutMs,
        registry: options.registry,
      },
    );
    if (typeof result === "string" || result.exitCode !== EXIT_OK) {
      return undefined;
    }
    const token = result.stdout.trim();
    return token === "" ? undefined : token;
  };
}
