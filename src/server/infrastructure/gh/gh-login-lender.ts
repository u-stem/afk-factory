import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { uptime } from "node:os";
import { join } from "node:path";

import { isProcessAlive } from "@/server/infrastructure/db/database-lock";
import { GH_PINNED_ENV, ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import { EXIT_OK } from "@/server/infrastructure/gh/gh-outcome";
import { privateTemp } from "@/server/infrastructure/private-temp";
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

// 貸したフォルダの名前。貸したサーバーの pid と、貸した時刻(ミリ秒)で始まる。
const LENT_NAME = /^(\d+)-(\d+)-/;

// もう動いていないサーバーが貸したままの、ログインを消す。
// Mac を起動し直すと、同じ pid が別のプロセスに付きうるので、起動より前に貸したものは、pid を見ずに消す。
function clearLeftovers(folder: string): void {
  const startedAt = Date.now() - uptime() * 1000;
  for (const name of readdirSync(folder)) {
    const lent = LENT_NAME.exec(name);
    if (lent === null) continue;
    const [, pid, at] = lent;
    if (Number(at) >= startedAt && isProcessAlive(Number(pid))) continue;
    rmSync(join(folder, name), { recursive: true, force: true });
  }
}

/**
 * 利用者の gh のログインを、gh の設定とキーチェーンに届かないコマンドへ、短い間だけ貸すものを作る。
 *
 * 人が渡すと決めたコマンドにだけ使う。
 * トークンは、環境変数では渡さない。同じ利用者のプロセスの環境は、ほかの囲いの中からも、`ps` で読めるため。
 * 代わりに、gh の設定のフォルダに書き、`use` が終わるか、サーバーが終わるときに消す。
 * 強制終了したサーバーが残したものは、作るときに消す。開発のサーバーは置き場を分け合うので、動いているサーバーのものには触れない。
 *
 * @param options `command` は gh のパスか名前。`env` はサーバーの環境(`process.env`)。`timeoutMs` は、トークンを読むのを諦めるまでのミリ秒。
 *   `dir` は、貸すたびのフォルダを置く、もうあるフォルダの絶対パス。どの囲いからも読めない場所にし、貸したフォルダは、借りるコマンドの囲いにだけ読ませる。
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
  async function readToken(): Promise<string | undefined> {
    const result = await runCommandResult(
      [options.command, "auth", "token", "--hostname", GH_PINNED_ENV.GH_HOST],
      {
        cwd: privateTemp(),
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
  function write(dir: string, token: string): boolean {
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

  clearLeftovers(options.dir);
  return async (use) => {
    const token = await readToken();
    const name = `${process.pid}-${Date.now()}-${Bun.randomUUIDv7()}`;
    const dir = join(options.dir, name);
    const takeBack = () => rmSync(dir, { recursive: true, force: true });
    // サーバーは、合図を受けると、貸し終わりを待たずに `process.exit` で終わる。
    process.on("exit", takeBack);
    try {
      return await use(
        token !== undefined && write(dir, token) ? dir : undefined,
      );
    } finally {
      process.off("exit", takeBack);
      takeBack();
    }
  };
}
