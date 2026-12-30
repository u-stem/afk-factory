import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { childEnv } from "@/server/infrastructure/process/child-env";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";
import { sandboxExecArgv } from "@/server/infrastructure/sandbox/sbx-command";

/** VM の中へ入る口。 */
export type SandboxEntry = {
  /** `sbx` のパスか名前。 */
  readonly command: string;
  /** サーバーの環境(`process.env`)。許した変数だけを、`sbx` に写す。VM の中には渡らない。 */
  readonly env: Readonly<Record<string, string | undefined>>;
};

/** VM の中で動かす、1つのコマンド。 */
type SandboxProcess = {
  /** この Mac で起動する引数の並び。 */
  readonly argv: readonly string[];
  /** 起動するときの環境変数のすべて。 */
  readonly env: Readonly<Record<string, string>>;
  /**
   * VM の中のコマンドを、子孫ごと止める。同じ VM のほかのコマンドとコンテナは、動いたまま残る。
   *
   * 起動したプロセスを止めても、VM の中のコマンドは残るので、途中でやめたときは必ず呼ぶ。投げない。
   */
  stop(): Promise<void>;
  /** 環境変数を書いたファイルを消す。コマンドが終わった後に呼ぶ。 */
  dispose(): void;
};

// VM の中を止めるのを待つ時間の上限(ミリ秒)。
const STOP_TIMEOUT_MS = 10_000;

// 自分のプロセスグループの長としてコマンドを動かし、終わったら、グループに残った子孫を止める。
// Mac で動かすとき(`spawn-command.ts`)と、同じ後始末である。グループの番号は、外から止めるときのために `$1` に書く。
// VM の `sh` は dash で、`kill` が `--` を受け付けない。
const RUN_AS_GROUP = `pid_file=$1; shift
setsid --wait /bin/sh -c 'echo $$ > "$0"; exec "$@"' "$pid_file" "$@"
code=$?
kill -KILL "-$(cat "$pid_file")" 2>/dev/null
rm -f "$pid_file"
exit "$code"`;

// 始まった直後は、番号のファイルがまだないことがあるので、少しだけ待つ。
const STOP_GROUP = `tries=0
while [ ! -s "$1" ] && [ "$tries" -lt 10 ]; do sleep 0.1; tries=$((tries + 1)); done
kill -KILL "-$(cat "$1")" 2>/dev/null
rm -f "$1"`;

function envFileText(env: Readonly<Record<string, string>>): string {
  return Object.entries(env)
    .map(([name, value]) => {
      if (/[\r\n]/.test(value)) {
        throw new Error(`the value of ${name} has a line break`);
      }
      return `${name}=${value}\n`;
    })
    .join("");
}

/**
 * コマンドを、VM の中で動かす用意をする。起動するのは、呼ぶ側である。
 *
 * @param entry VM の中へ入る口。
 * @param target `name` は VM の名前。`cwd` は、VM の中の作業フォルダ。
 *   `env` は、コマンドに足す環境変数。`PATH` や `HOME` は、VM のものが使われるので、渡さない。値に改行は使えない。
 * @param argv 実行するコマンドの、VM の中のパスか名前と、その引数。
 */
export function enterSandbox(
  entry: SandboxEntry,
  target: {
    readonly name: string;
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
  },
  argv: readonly string[],
): SandboxProcess {
  const text = envFileText(target.env);
  // `mkdtemp` は、本人だけが読める権限で作る。
  const folder = mkdtempSync(join(tmpdir(), "afk-sandbox-env-"));
  const envFile = join(folder, "env");
  writeFileSync(envFile, text, { mode: 0o600 });
  const pidFile = `/tmp/afk-${crypto.randomUUID()}.pid`;
  const env = childEnv(entry.env, {});
  const { command } = entry;
  const { name, cwd } = target;
  return {
    argv: sandboxExecArgv({ command, name, cwd, envFile }, [
      "/bin/sh",
      "-c",
      RUN_AS_GROUP,
      "afk-run",
      pidFile,
      ...argv,
    ]),
    env,
    async stop() {
      await runCommandResult(
        sandboxExecArgv({ command, name, cwd: "/", envFile: null }, [
          "/bin/sh",
          "-c",
          STOP_GROUP,
          "afk-stop",
          pidFile,
        ]),
        { cwd: tmpdir(), env, timeoutMs: STOP_TIMEOUT_MS },
      );
    },
    dispose() {
      rmSync(folder, { recursive: true, force: true });
    },
  };
}
