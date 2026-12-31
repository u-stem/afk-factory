import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { GH_PINNED_ENV, ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import { EXIT_OK } from "@/server/infrastructure/gh/gh-outcome";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

/**
 * 利用者の gh のログインを、`use` が終わるまで貸す関数。
 *
 * `use` は、`GH_CONFIG_DIR` に渡すフォルダの絶対パスを受ける。貸せなければ undefined を受ける。
 */
export type GhLoginLender = <T>(
  use: (configDir: string | undefined) => Promise<T>,
) => Promise<T>;

/**
 * 利用者の gh のログインを、gh の設定とキーチェーンに届かないコマンドへ、短い間だけ貸すものを作る。
 *
 * 人が渡すと決めたコマンドにだけ使う。
 * トークンは、環境変数では渡さない。同じ利用者のプロセスの環境は、ほかの囲いの中からも、`ps` で読めるため。
 * 代わりに、gh の設定のフォルダに書き、終わったら消す。落ちたサーバーが残したものは、作るときに消す。
 *
 * @param options `command` は gh のパスか名前。`env` はサーバーの環境(`process.env`)。`timeoutMs` は、トークンを読むのを諦めるまでのミリ秒。
 *   `dir` は、貸す間だけ作るフォルダの絶対パス。どの囲いからも読めない場所にし、借りるコマンドの囲いにだけ読ませる。重ねて貸さないこと。
 *   `registry` があれば、動いている間の gh を登録し、`stopAll` で止められるようにする。
 * @returns github.com のログインを貸す関数。`use` が投げたときと、貸したものを消せなかったときだけ、例外を投げる。
 */
export function createGhLoginLender(options: {
  readonly command: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly dir: string;
  readonly registry?: ProcessRegistry;
}): GhLoginLender {
  const { dir } = options;
  const takeBack = () => rmSync(dir, { recursive: true, force: true });

  async function readToken(): Promise<string | undefined> {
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
  }

  // 書けたら真。
  function write(token: string): boolean {
    try {
      mkdirSync(dir, { mode: 0o700 });
      // 版がないと、gh は、古い形の設定と見て、書き直そうとする。
      writeFileSync(join(dir, "config.yml"), 'version: "1"\n');
      writeFileSync(
        join(dir, "hosts.yml"),
        `${GH_PINNED_ENV.GH_HOST}:\n    oauth_token: ${JSON.stringify(token)}\n`,
        { mode: 0o600 },
      );
      return true;
    } catch {
      return false;
    }
  }

  takeBack();
  return async (use) => {
    const token = await readToken();
    try {
      return await use(token !== undefined && write(token) ? dir : undefined);
    } finally {
      takeBack();
    }
  };
}
