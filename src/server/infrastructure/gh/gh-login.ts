import { tmpdir } from "node:os";

import type { GhLogin } from "@/server/application/ports/gh-login";
import { GH_PINNED_ENV, ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import { AUTH_STATUS_ARGS } from "@/server/infrastructure/gh/gh-outcome";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommand } from "@/server/infrastructure/process/spawn-command";

/**
 * 利用者の `gh` のログインを、`gh auth status` で確かめる `GhLogin` を作る。
 *
 * 環境は、clone と push と PR の作成に使う gh と同じにする(`ghLoginEnv`)。
 * エージェントに渡す空の `GH_CONFIG_DIR` は使わない。確かめたいのは、ファクトリーが使うログインのため。
 * `gh auth status` は、ログインしていないときとトークンが使えないときに 1 で終わる。
 * 0 以外はすべて、ログインしていないとみなす。動かせなかったときも同じ。
 * 着手の前の確かめなので、確かめられないまま着手するより、着手しない方を選ぶ。
 *
 * @param options `command` は実行する gh のパスか名前。テストは偽の gh を渡す。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを gh に写す。
 *   `timeoutMs` は、`gh auth status` を諦めるまでのミリ秒。
 *   `registry` があれば、動いている gh を登録し、`stopAll` で止められるようにする。
 * @returns ログインの状態の ports。
 */
export function createGhLogin(options: {
  readonly command: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly registry?: ProcessRegistry;
}): GhLogin {
  return {
    async check() {
      // 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを読ませないため。
      const outcome = await runCommand([options.command, ...AUTH_STATUS_ARGS], {
        cwd: tmpdir(),
        env: childEnv(options.env, {
          ...ghLoginEnv(options.env),
          ...GH_PINNED_ENV,
        }),
        timeoutMs: options.timeoutMs,
        registry: options.registry,
      });
      return outcome?.exitCode === 0;
    },
  };
}
