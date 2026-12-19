/**
 * サーバーの PATH の先頭に置く、偽のコマンドを書き出す。`bun preview` と e2e が使う。
 *
 * 本番のコードには、見本のための分岐を入れない。サーバーは、本物と同じ名前の偽物を PATH から見つける。
 * 偽物は、サーバーの子の環境(`PATH`、`HOME`、`USER`、`LANG`、`TMPDIR`、`SHELL` だけ)で動く。
 * なので、偽物が読む置き場の絶対パスは、書き出すときにスクリプトに埋め込む。
 * エージェントの PATH からは `/mise/installs/` が除かれるので、bun も絶対パスで呼ぶ。
 */

import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";

/** 書き出した偽物と、その置き場。どれも絶対パス。 */
export type Fakes = {
  /** PATH の先頭に足すフォルダ。`claude`、`gh`、`git`、`caffeinate`、`afkctl` を置く。 */
  readonly bin: string;
  /** origin の bare リポジトリを `<owner>/<name>.git` に置くフォルダ。 */
  readonly origins: string;
  /** 偽の gh の置き場。PR の番号の数と、PR の状態と、リポジトリの権限などを置く。 */
  readonly ghState: string;
  /** 偽の claude の置き場。セッションの値と、眠っている pid を置く。 */
  readonly claudeState: string;
  /** 偽の caffeinate の置き場。起動のたびに、自分の pid を名前にしたファイルを置く。 */
  readonly caffeinateState: string;
  /** git の包みが、利用者の設定の代わりに読ませる設定のファイル。 */
  readonly gitConfig: string;
  /**
   * 偽の `afkctl` が、標準出力にそのまま出す報告のファイル。新しい版の見張りが読む。
   * 見本は、新しいリリースがある報告を置く。ほかの状態を見るときは、この中身を書き換える。
   */
  readonly afkctlReport: string;
};

// コミットの作者と、既定のブランチ。利用者の git の設定を読ませないので、ここで決める。
const GIT_CONFIG = [
  "[user]",
  "\tname = fakes",
  "\temail = fakes@example.invalid",
  "[init]",
  "\tdefaultBranch = main",
  "",
].join("\n");

// 偽の afkctl が出す、既定の報告。新しいリリース(v0.22.0)があって、更新できる。
// 動いている版は、見本のサーバーの版(`server-env.ts` の `FIXED_VERSION`)と同じタグにする。
const AFKCTL_REPORT = JSON.stringify({
  format: 1,
  service: { port: 23500 },
  head: { tag: "v0.2.0", commit: "0123456789abcdef".repeat(2) + "01234567" },
  latest: { tag: "v0.22.0", commit: "fedcba9876543210".repeat(2) + "fedcba98" },
  update: true,
  blocker: null,
});

/**
 * 文字列を、シェルの1語のまま読まれるように単一引用符で囲む。
 *
 * @param text 囲む文字列。
 * @returns `'` は `'\''` にする。
 */
export function shellQuote(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

// 偽の caffeinate。本物の caffeinate を動かさない。
// 自分の pid を名前にしたファイルを置き、止められるまで待つ。サーバーがプロセスグループごと止めたかを、テストが pid で確かめる。
// 引数は読まない。本物のように `-w` の pid の終わりは見ないので、サーバーが SIGKILL で消えたときは、呼んだ側の後片付けが止める。
// `exec` で置き換えると trap が消えるので、`sleep` を子にして待つ。
// TERM などで終わるときは、自分の pid のファイルを消す。pid が使い回された後に、別のプロセスを止めないため。
// SIGKILL は trap できないので、サーバーが止めたときのファイルは残る。呼んだ側が、止まったと確かめた後に消す。
function caffeinateScript(fakes: Fakes): string {
  return [
    "#!/bin/sh",
    `file=${shellQuote(fakes.caffeinateState)}"/$$"`,
    // trap は、ファイルを置く前に仕掛ける。置いた直後に TERM が届いても、ファイルを消して終わるため。
    'sleeper=""',
    `trap 'rm -f "$file"; [ -n "$sleeper" ] && kill "$sleeper" 2>/dev/null; exit 0' TERM INT HUP`,
    ': > "$file"',
    "sleep 86400 &",
    "sleeper=$!",
    'wait "$sleeper"',
    'rm -f "$file"',
    "",
  ].join("\n");
}

// bun で TypeScript の偽物を動かす包み。最初の引数たちに、置き場などのフォルダを渡す。
function bunScript(script: string, leading: readonly string[]): string {
  const words = [process.execPath, script, ...leading].map(shellQuote);
  return ["#!/bin/sh", `exec ${words.join(" ")} "$@"`, ""].join("\n");
}

// git の包み。GitHub の URL を一時フォルダの origin に置き換え、本物の git を動かす。
// 置き換えられない形で github.com を含む引数があれば、本物の GitHub に出ないよう、git を動かさずに 2 で終わる。
// 利用者の git の設定(`~/.gitconfig` とシステムの設定)は読ませず、偽物の設定を読ませる。
// 引数を作り直すのは、`for` が元の引数を先に読み切ることを使う、POSIX のシェルの書き方。
function gitScript(realGit: string, fakes: Fakes): string {
  return [
    "#!/bin/sh",
    `GIT_CONFIG_GLOBAL=${shellQuote(fakes.gitConfig)}`,
    "GIT_CONFIG_NOSYSTEM=1",
    "export GIT_CONFIG_GLOBAL GIT_CONFIG_NOSYSTEM",
    "for arg do",
    "  shift",
    '  case "$arg" in',
    "    https://github.com/*/*.git)",
    `      arg=${shellQuote(`file://${fakes.origins}/`)}"\${arg#https://github.com/}"`,
    "      ;;",
    "    *github.com*)",
    `      echo "fake git wrapper: refusing an argument that reaches GitHub: $arg" >&2`,
    "      exit 2",
    "      ;;",
    "  esac",
    '  set -- "$@" "$arg"',
    "done",
    `exec ${shellQuote(realGit)} "$@"`,
    "",
  ].join("\n");
}

// 偽の afkctl。新しい版の見張りが動かす `afkctl update --check --json --server-pid <pid>` にだけ答える。
// 報告のファイルの中身を、そのまま標準出力に出す。ほかの引数では、何もせずに 2 で終わる。
// 本物の afkctl、git、gh、launchd には触れない。
function afkctlScript(fakes: Fakes): string {
  return [
    "#!/bin/sh",
    '[ "$1" = update ] && [ "$2" = --check ] && [ "$3" = --json ] && [ "$4" = --server-pid ] && [ "$#" -eq 5 ] || {',
    '  echo "fake afkctl: unexpected arguments: $*" >&2',
    "  exit 2",
    "}",
    `exec cat ${shellQuote(fakes.afkctlReport)}`,
    "",
  ].join("\n");
}

async function writeExecutable(path: string, text: string): Promise<void> {
  await Bun.write(path, text);
  await chmod(path, 0o755);
}

/**
 * 偽の `claude`、`gh`、`caffeinate`、`afkctl` と、git の包みを書き出す。
 *
 * @param folder 置き場を作るフォルダ。呼ぶ側が作って消す。
 * @param realGit 包みから動かす本物の git の絶対パス。
 * @returns 書き出した偽物と置き場。
 */
export async function writeFakes(
  folder: string,
  realGit: string,
): Promise<Fakes> {
  const fakes: Fakes = {
    bin: join(folder, "bin"),
    origins: join(folder, "origins"),
    ghState: join(folder, "gh"),
    claudeState: join(folder, "claude"),
    caffeinateState: join(folder, "caffeinate"),
    gitConfig: join(folder, "gitconfig"),
    afkctlReport: join(folder, "afkctl-report.json"),
  };
  for (const dir of [
    fakes.bin,
    fakes.origins,
    fakes.ghState,
    fakes.caffeinateState,
  ]) {
    await mkdir(dir, { recursive: true });
  }
  for (const dir of ["sessions", "sleeping"]) {
    await mkdir(join(fakes.claudeState, dir), { recursive: true });
  }
  await Bun.write(fakes.gitConfig, GIT_CONFIG);
  await Bun.write(fakes.afkctlReport, `${AFKCTL_REPORT}\n`);
  await writeExecutable(
    join(fakes.bin, "claude"),
    bunScript(join(import.meta.dir, "fake-claude.ts"), [fakes.claudeState]),
  );
  await writeExecutable(
    join(fakes.bin, "gh"),
    bunScript(join(import.meta.dir, "fake-gh.ts"), [
      fakes.ghState,
      fakes.origins,
      join(fakes.bin, "git"),
    ]),
  );
  await writeExecutable(join(fakes.bin, "git"), gitScript(realGit, fakes));
  await writeExecutable(join(fakes.bin, "caffeinate"), caffeinateScript(fakes));
  await writeExecutable(join(fakes.bin, "afkctl"), afkctlScript(fakes));
  return fakes;
}
