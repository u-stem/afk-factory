import { privateTemp } from "@/server/infrastructure/private-temp";
import { childEnv } from "@/server/infrastructure/process/child-env";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";
import { sandboxExecArgv } from "@/server/infrastructure/sandbox/sbx-command";

/** VM の中へ入る口。 */
export type SandboxEntry = {
  /** `sbx` のパスか名前。 */
  readonly command: string;
  /** サーバーの環境(`process.env`)。許した変数だけを、`sbx` に写す。VM の中には渡らない。 */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** ファクトリーの記録に残す受け口。VM の中を止められたか分からないときに書く。 */
  readonly log: (message: string) => void;
};

/** VM の中で動かす、1つのコマンド。 */
export type SandboxProcess = {
  /** この Mac で起動する引数の並び。 */
  readonly argv: readonly string[];
  /** 起動するときの環境変数のすべて。 */
  readonly env: Readonly<Record<string, string>>;
  /** 起動するときに、標準入力に渡す文字列。 */
  readonly stdin: string;
  /**
   * VM の中のコマンドを、子孫ごと止める。同じ VM のほかのコマンドとコンテナは、動いたまま残る。
   *
   * 起動したプロセスが終わっても、VM の中のコマンドが終わったとは限らない(`sbx` だけが落ちたときなど)。
   * 終わり方によらず、必ず呼んで、待つ。まだ始まっていなければ、この後も始まらない。
   * 何度呼んでも、止めるのは1回だけである。投げない。
   * 止まっている VM は、これで起きる(`sbx exec` が起こす)。VM を止めるのは、これを待った後にする。
   *
   * @returns コマンドが自分で終わっていたら真。途中で止めたとき、始まっていなかったとき、VM に聞けなかったときは偽。
   */
  close(): Promise<boolean>;
};

/** VM の中で動かせないこと。`problem` は、失敗の説明に使う文。 */
export type SandboxProblem = { readonly problem: string };

// VM の中を止めるのを待つ時間の上限(ミリ秒)。`sbx` のデーモンが落ちていると、起こし直すのに10秒ほどかかる。
const CLOSE_TIMEOUT_MS = 30_000;

// 自分のプロセスグループの長としてコマンドを動かし、終わったら、グループに残った子孫を止める。
// Mac で動かすとき(`spawn-command.ts`)と、同じ後始末である。
// グループの番号は、外から止めるときのために `$1` に書く。`ln` は、先に止められていれば(`CLOSE_GROUP`)失敗するので、始めない。
// VM の `sh` は dash で、`kill` が `--` を受け付けない。
// ひな形に入れた mise の shims を、`PATH` の先頭に足す。リポジトリの `mise.toml` に従って、道具の版を選ばせるため。
const RUN_AS_GROUP = `group=$1; shift
export PATH="$HOME/.local/share/mise/shims:$PATH"
setsid --wait /bin/sh -c 'echo $$ > "$0.new"; ln "$0.new" "$0" 2>/dev/null || exit; exec "$@"' "$group" "$@"
code=$?
kill -KILL "-$(cat "$group")" 2>/dev/null
: > "$group.ended"
exit "$code"`;

// コマンドが自分で終わっていなかったときの、`CLOSE_GROUP` の終了コード。
const EXIT_CUT = 3;

// まだ始まっていなければ、番号のファイルを先に作って、始まらないようにする。始まっていれば、グループごと止める。
const CLOSE_GROUP = `echo closed > "$1.closed"
ln "$1.closed" "$1" 2>/dev/null || kill -KILL "-$(cat "$1")" 2>/dev/null
[ -e "$1.ended" ] || exit ${EXIT_CUT}
rm -f "$1" "$1".*`;

/**
 * コマンドを、VM の中で動かす用意をする。起動するのは、呼ぶ側である。
 *
 * @param entry VM の中へ入る口。VM を使わないサーバーでは undefined。
 * @param target `name` は VM の名前。`cwd` は、VM の中の作業フォルダ。
 *   `env` は、コマンドに足す環境変数。`PATH` や `HOME` は、VM のものが使われるので、渡さない。値に改行は使えない。
 * @param argv 実行するコマンドの、VM の中のパスか名前と、その引数。
 * @returns 動かすコマンド。動かせなければ、その理由。
 */
export function enterSandbox(
  entry: SandboxEntry | undefined,
  target: {
    readonly name: string;
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
  },
  argv: readonly string[],
): SandboxProcess | SandboxProblem {
  if (entry === undefined) {
    return { problem: "the sandbox is not available: sbx is not installed" };
  }
  const variables = Object.entries(target.env);
  // 1行に1つしか書けないので、続きの行が、別の変数として読まれる。
  const broken = variables.find(([, value]) => /[\r\n]/.test(value));
  if (broken !== undefined) {
    return { problem: `the value of ${broken[0]} has a line break` };
  }
  const { command } = entry;
  const { name, cwd } = target;
  const env = childEnv(entry.env, {});
  // 起こし直した VM で、番号が別のプロセスを指さないよう、止まると消える場所に置く。
  const group = `/dev/shm/afk-${crypto.randomUUID()}`;

  async function closeGroup(): Promise<boolean> {
    const result = await runCommandResult(
      // `sudo` で始まったプロセスも止められるよう、管理者で流す。
      sandboxExecArgv({ command, name, cwd: "/", asRoot: true }, [
        "/bin/sh",
        "-c",
        CLOSE_GROUP,
        "afk-close",
        group,
      ]),
      { cwd: privateTemp(), env, timeoutMs: CLOSE_TIMEOUT_MS },
    );
    if (typeof result !== "string") {
      if (result.exitCode === 0) return true;
      if (result.exitCode === EXIT_CUT) return false;
    }
    const why =
      typeof result === "string"
        ? result
        : `exit code ${result.exitCode}: ${result.stderr.trim()}`;
    entry?.log(
      `Could not confirm that a command in the sandbox ${name} has stopped (${why})`,
    );
    return false;
  }

  let closing: Promise<boolean> | undefined;
  return {
    argv: sandboxExecArgv({ command, name, cwd, envFromStdin: true }, [
      "/bin/sh",
      "-c",
      RUN_AS_GROUP,
      "afk-run",
      group,
      ...argv,
    ]),
    env,
    stdin: variables.map(([key, value]) => `${key}=${value}\n`).join(""),
    close() {
      closing ??= closeGroup();
      return closing;
    },
  };
}
