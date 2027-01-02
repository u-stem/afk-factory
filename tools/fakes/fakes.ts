/**
 * サーバーの PATH の先頭に置く、偽のコマンドを書き出す。`bun preview` と e2e が使う。
 *
 * 本番のコードには、見本のための分岐を入れない。サーバーは、本物と同じ名前の偽物を PATH から見つける。
 * 偽物は、サーバーの子の環境(`PATH`、`HOME`、`USER`、`LANG`、`TMPDIR`、`SHELL` だけ)で動く。
 * なので、偽物が読む置き場の絶対パスは、書き出すときにスクリプトに埋め込む。
 * エージェントの PATH からは `/mise/installs/` が除かれるので、bun も絶対パスで呼ぶ。
 */

import { chmodSync, statSync } from "node:fs";
import { mkdir, rm, symlink } from "node:fs/promises";
import { join } from "node:path";

/** 書き出した偽物と、その置き場。どれも絶対パス。 */
export type Fakes = {
  /** PATH の先頭に足すフォルダ。`claude`、`gh`、`git`、`caffeinate`、CLI、`open`、`tailscale`、`sbx` を置く。 */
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
   * 偽の CLI が、標準出力にそのまま出す報告のファイル。新しい版の見張りが読む。
   * 見本は、新しいリリースがある報告を置く。ほかの状態を見るときは、この中身を書き換える。
   */
  readonly cliReport: string;
  /**
   * 偽の `afktory update --background` が、どう終わるかを決めるファイル。中身は、次のどれか1語である。
   * 見本は `updating` を置く。ほかの状態を見るときは、この中身を書き換えて、もう一度「更新する」を押す。
   *
   * - `updating`: 更新が動いている記録を書く。更新中の状態になる
   * - `rolled-back`: 元の版に戻した記録を書く
   * - `refused`: 何も変えずに断った記録を書く
   * - `unconfirmed`: 状態を確かめられない失敗の記録を書く
   * - `not-started`: 記録を書かず、断りの文を出して、0 以外で終わる
   * - `lost`: 記録を書かずに、0 で終わる。記録が現れない失敗になる
   */
  readonly cliUpdate: string;
  /**
   * 偽の `tailscale` の置き場。
   *
   * - `status.json`: `tailscale status --json` の答え。見本は、ログインしていて、HTTPS も使える
   * - `serve.json`: `tailscale serve status --json` の答え。見本は、まだ何もつないでいない
   *
   * 画面に出るコマンドから `sudo` を除いて流すと、`serve.json` が、入口につないだ答えに替わる。
   */
  readonly tailscaleState: string;
  /**
   * 偽の `sbx` の置き場。
   *
   * - `ls.json`: `sbx ls --json` の答え。最初は、VM が1台もない
   * - `usage`: 動いている VM の中を読むコマンドの答え。最初は空で、何も読めない
   * - `df.json`: `sbx df --json` の答え。最初は、何も使っていない
   */
  readonly sbxState: string;
  /** 偽の `open` が、開くように頼まれた URL を、1行ずつ書き足すファイル。最初はない。 */
  readonly openedUrls: string;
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

// 偽の CLI が出す、既定の報告。新しいリリース(v0.22.0)があって、更新できる。
// 動いている版は、見本のサーバーの版(`server-env.ts` の `FIXED_VERSION`)と同じタグにする。
const CLI_REPORT = JSON.stringify({
  format: 1,
  service: { port: 23500 },
  head: { tag: "v0.2.0", commit: "0123456789abcdef".repeat(2) + "01234567" },
  latest: { tag: "v0.22.0", commit: "fedcba9876543210".repeat(2) + "fedcba98" },
  update: true,
  blocker: null,
});

/** 偽の Tailscale が、この Mac に付けた名前と、持ち主のログイン名。 */
export const FAKE_TAILSCALE = {
  host: "my-mac.example.ts.net",
  login: "owner@example.com",
} as const;

const TAILSCALE_STATUS = JSON.stringify({
  BackendState: "Running",
  CertDomains: [FAKE_TAILSCALE.host],
  Self: { DNSName: `${FAKE_TAILSCALE.host}.`, UserID: 42 },
  User: { "42": { ID: 42, LoginName: FAKE_TAILSCALE.login } },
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

// 片付けから漏れた偽の caffeinate が、自分で終わるまでの上限の秒数。24時間。
const CAFFEINATE_LIMIT_SECONDS = 86_400;

// 偽の caffeinate。本物の caffeinate を動かさない。
// 自分の pid を名前にしたファイルを置き、止められるまで待つ。サーバーがプロセスグループごと止めたかを、テストが pid で確かめる。
// 引数は読まない。本物のように `-w` の pid の終わりは見ないので、サーバーが SIGKILL で消えたときは、呼んだ側の後片付けが止める。
// 後片付けも強制終了されたときに残り続けないよう、自分の pid のファイルか置き場のフォルダが消えたときと、上限の時間が過ぎたときは、自分で終わる。
// `exec` で置き換えると trap が消えるので、`sleep` を子にして待つ。
// `sleep` は短くして繰り返す。`wait` に入る直前に届いた TERM の trap は、`wait` が終わるまで動かないため。長く眠ると、止まらなくなる。
// TERM などと上限の時間で終わるときは、自分の pid のファイルを消す。pid が使い回された後に、別のプロセスを止めないため。
// SIGKILL は trap できないので、サーバーが止めたときのファイルは残る。呼んだ側が、止まったと確かめた後に消す。
/**
 * 偽の caffeinate の本文を作る。
 *
 * @param stateDir 自分の pid を名前にしたファイルを置くフォルダの絶対パス。
 * @param limitSeconds 止められなくても終わるまでの秒数。1秒の `sleep` の回数で数えるので、実際は少し長い。
 * @returns `/bin/sh` のスクリプト。
 */
export function caffeinateScript(
  stateDir: string,
  limitSeconds: number,
): string {
  return [
    "#!/bin/sh",
    `file=${shellQuote(stateDir)}"/$$"`,
    // trap は、ファイルを置く前に仕掛ける。置いた直後に TERM が届いても、ファイルを消して終わるため。
    'sleeper=""',
    `trap 'rm -f "$file"; [ -n "$sleeper" ] && kill "$sleeper" 2>/dev/null; exit 0' TERM INT HUP`,
    ': > "$file"',
    `left=${limitSeconds}`,
    'while [ -e "$file" ] && [ "$left" -gt 0 ]; do',
    "  sleep 1 &",
    "  sleeper=$!",
    '  wait "$sleeper"',
    '  sleeper=""',
    "  left=$((left - 1))",
    "done",
    'rm -f "$file"',
    "exit 0",
    "",
  ].join("\n");
}

// bun で TypeScript の偽物を動かす包み。最初の引数たちに、置き場などのフォルダを渡す。
function bunScript(script: string, leading: readonly string[]): string {
  const words = [process.execPath, script, ...leading].map(shellQuote);
  return ["#!/bin/sh", `exec ${words.join(" ")} "$@"`, ""].join("\n");
}

// GitHub のアカウントの公開用のメールアドレスの、終わりの形。コミットの署名(`COMMIT_TRAILER`)が含む。
// シェルの特別な文字(`>`)を含むので、引用符で囲んで書く。
const PUBLIC_ADDRESS_END = '"@users.noreply.github.com>"';

// git の包み。GitHub の URL を一時フォルダの origin に置き換え、本物の git を動かす。
// 置き換えられない形で github.com を含む引数があれば、本物の GitHub に出ないよう、git を動かさずに 2 で終わる。
// 署名のメールアドレスだけは、除いてから見る。コミットのメッセージの中の名前で、向き先にはならないため。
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
    "  esac",
    '  rest="$arg"',
    `  while case "$rest" in *${PUBLIC_ADDRESS_END}*) true ;; *) false ;; esac; do`,
    `    rest="\${rest%%${PUBLIC_ADDRESS_END}*}\${rest#*${PUBLIC_ADDRESS_END}}"`,
    "  done",
    '  case "$rest" in',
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

// 偽の CLI。サーバーが動かす2つの呼び出しにだけ答える。ほかの引数では、何もせずに 2 で終わる。
// 本物の CLI、git、gh、launchd には触れない。
//
// - `update --check --json --server-pid <pid>`: 報告のファイルの中身を、そのまま標準出力に出す(新しい版の見張り)
// - `update --background --server-pid <pid>`: 更新の記録(`update.json`)を、シナリオに従って書いて終わる(画面の「更新する」)
//   更新の job は動かさない。サーバーが読む記録だけを、サーバーのデータのフォルダに置く。
//
// データのフォルダは、サーバーが運ぶ `XDG_DATA_HOME` の隣の `data` である(`serverEnv`)。`XDG_DATA_HOME` 自身は、まだなくてもよい。
// サーバーが作るフォルダ(`repos`)を持たなければ、何も書かない。ほかの場所に、記録を置かないため。
// 記録の時刻は、ミリ秒を 999 にする。サーバーが更新を始めると決めた時刻より、前に見えないためである。
// 止める段階に進むシナリオ(`rolled-back`、`unconfirmed`)では、本物と同じく、更新が終わった時刻(`last-update.json`)も書く。
// こちらのミリ秒は 000 にする。今より後の時刻は、サーバーが間隔を待たないためである。
function cliScript(fakes: Fakes): string {
  const from =
    '{"tag":"v0.2.0","commit":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}';
  const to =
    '{"tag":"v0.22.0","commit":"fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"}';
  return [
    "#!/bin/sh",
    'if [ "$#" -eq 5 ] && [ "$1" = update ] && [ "$2" = --check ] && [ "$3" = --json ] && [ "$4" = --server-pid ]; then',
    `  exec cat ${shellQuote(fakes.cliReport)}`,
    "fi",
    'if [ "$#" -ne 4 ] || [ "$1" != update ] || [ "$2" != --background ] || [ "$3" != --server-pid ]; then',
    '  echo "fake afktory: unexpected arguments: $*" >&2',
    "  exit 2",
    "fi",
    'data="${XDG_DATA_HOME%/*}/data"',
    '[ -n "${XDG_DATA_HOME:-}" ] && [ -d "$data/repos" ] || {',
    '  echo "fake afktory: no data folder of the server" >&2',
    "  exit 2",
    "}",
    `scenario=$(cat ${shellQuote(fakes.cliUpdate)})`,
    "second=$(date -u +%Y-%m-%dT%H:%M:%S)",
    'now="$second.999Z"',
    'case "$scenario" in',
    "  updating) phase=tools; outcome=null; message=null ;;",
    `  rolled-back) phase=rollback; outcome='"rolled-back"'; message='"更新に失敗しました: 新しいサーバーが答えませんでした。"' ;;`,
    `  refused) phase=hold; outcome='"refused"'; message='"実行が進行中です。今更新すると、進行中の実行は一時停止になります。"' ;;`,
    `  unconfirmed) phase=stop; outcome='"unconfirmed"'; message='"サービスを外す途中で、状態を確かめられなくなりました。"' ;;`,
    '  not-started) echo "afktory: 更新は、すでに動いています。" >&2; exit 1 ;;',
    "  lost) exit 0 ;;",
    '  *) echo "fake afktory: unknown scenario: $scenario" >&2; exit 2 ;;',
    "esac",
    `from='${from}'`,
    `to='${to}'`,
    `printf '{"format":1,"pid":%s,"from":%s,"to":%s,"phase":"%s","outcome":%s,"message":%s,"startedAt":"%s","updatedAt":"%s"}\\n' "$$" "$from" "$to" "$phase" "$outcome" "$message" "$now" "$now" > "$data/update.json.tmp"`,
    'case "$scenario" in',
    "  rolled-back | unconfirmed)",
    `    printf '{"format":1,"at":"%s.000Z"}\\n' "$second" > "$data/last-update.json.tmp"`,
    '    mv "$data/last-update.json.tmp" "$data/last-update.json" ;;',
    "esac",
    'mv "$data/update.json.tmp" "$data/update.json"',
    "",
  ].join("\n");
}

// 偽の `open`。ブラウザを開かず、頼まれた URL を残すだけにする。
function openScript(fakes: Fakes): string {
  return [
    "#!/bin/sh",
    '[ "$#" -eq 1 ] || { echo "fake open: expected one URL" >&2; exit 2; }',
    `printf '%s\\n' "$1" >> ${shellQuote(fakes.openedUrls)}`,
    "",
  ].join("\n");
}

// 偽の tailscale。本物の Tailscale には触れない。サーバーが読む2つの答えと、利用者が1回だけ流すコマンドだけを受ける。
function tailscaleScript(stateDir: string): string {
  const status = shellQuote(join(stateDir, "status.json"));
  const serve = shellQuote(join(stateDir, "serve.json"));
  const served = `{"Web":{"${FAKE_TAILSCALE.host}:443":{"Handlers":{"/":{"Proxy":"%s"}}}}}`;
  return [
    "#!/bin/sh",
    'case "$*" in',
    `  "status --json") exec cat ${status} ;;`,
    `  "serve status --json") exec cat ${serve} ;;`,
    `  "serve --bg unix:"*) printf ${shellQuote(served)} "$3" > ${serve} ;;`,
    '  *) echo "fake tailscale: unexpected arguments: $*" >&2; exit 2 ;;',
    "esac",
    "",
  ].join("\n");
}

// 偽の sbx。VM は動かさない。サーバーが読む答えと、片付けの操作だけを受ける。
// 止めたり消したりしても、一覧は変えない。見本の VM が、見回りで消えないためである。
function sbxScript(stateDir: string): string {
  const secrets = '{"secrets":[{"scope":"global","name":"anthropic"}]}';
  const version = '{"client":{"version":"v0.57.0"}}';
  return [
    "#!/bin/sh",
    'case "$*" in',
    `  "--no-input version --json") echo ${shellQuote(version)} ;;`,
    `  "--no-input df --json") exec cat ${shellQuote(join(stateDir, "df.json"))} ;;`,
    `  "--no-input ls --json") exec cat ${shellQuote(join(stateDir, "ls.json"))} ;;`,
    `  "--no-input secret ls --json") echo ${shellQuote(secrets)} ;;`,
    `  "--no-input exec --no-progress afk-"*) exec cat ${shellQuote(join(stateDir, "usage"))} ;;`,
    '  "--no-input stop afk-"* | "--no-input rm --force afk-"*) exit 0 ;;',
    '  *) echo "fake sbx: unexpected arguments: $*" >&2; exit 2 ;;',
    "esac",
    "",
  ].join("\n");
}

// macOS は、新しい実行ファイルの初回の起動だけを、数百ミリ秒かけて検査する。
// 実行するファイルをこの1つに固定し、置き場ごとに変わる中身は、実行ファイルでない本文に書く。
// テストの補助の `placeFakeCommand` と同じ形だが、`bun preview` と e2e も使うので、テストの補助には頼らない。
const ENTRY = join(import.meta.dir, "fake-entry.sh");

// 置いたパスに直に書くと、リンクの先の入口が変わり、ほかの置き場の偽物が壊れる。書いた側が、その場で落ちるようにする。
// git は書き込みの権限を記録しないので、チェックアウトの後に外す。外れていれば、並行して動くほかの呼び出しのために、触らない。
function protectEntry(): void {
  if ((statSync(ENTRY).mode & 0o222) !== 0) {
    chmodSync(ENTRY, 0o555);
  }
}

// `path` を共有の入口へのリンクにし、`text` の本文を隣の `<path>.body` に書く。
// 本文の `#!` の行は、入口が `/bin/sh` で読むので、ただのコメントになる。
async function writeExecutable(path: string, text: string): Promise<void> {
  await Bun.write(`${path}.body`, text);
  await rm(path, { force: true });
  await symlink(ENTRY, path);
}

/**
 * 偽の `claude`、`codex`、`gh`、`caffeinate`、CLI、`open`、`tailscale`、`sbx` と、git の包みを書き出す。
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
    cliReport: join(folder, "cli-report.json"),
    cliUpdate: join(folder, "cli-update"),
    tailscaleState: join(folder, "tailscale"),
    sbxState: join(folder, "sbx"),
    openedUrls: join(folder, "opened-urls"),
  };
  protectEntry();
  for (const dir of [
    fakes.bin,
    fakes.origins,
    fakes.ghState,
    fakes.caffeinateState,
    fakes.tailscaleState,
    fakes.sbxState,
  ]) {
    await mkdir(dir, { recursive: true });
  }
  for (const dir of ["sessions", "sleeping"]) {
    await mkdir(join(fakes.claudeState, dir), { recursive: true });
  }
  await Bun.write(fakes.gitConfig, GIT_CONFIG);
  await Bun.write(fakes.cliReport, `${CLI_REPORT}\n`);
  await Bun.write(fakes.cliUpdate, "updating\n");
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
  // 本物の codex を動かさない。ログインを尋ねられたら、いつも、ログインしていないと答える。
  await writeExecutable(join(fakes.bin, "codex"), "#!/bin/sh\nexit 1\n");
  await writeExecutable(join(fakes.bin, "git"), gitScript(realGit, fakes));
  await writeExecutable(
    join(fakes.bin, "caffeinate"),
    caffeinateScript(fakes.caffeinateState, CAFFEINATE_LIMIT_SECONDS),
  );
  await writeExecutable(join(fakes.bin, "afktory"), cliScript(fakes));
  await writeExecutable(join(fakes.bin, "open"), openScript(fakes));
  await Bun.write(join(fakes.tailscaleState, "status.json"), TAILSCALE_STATUS);
  await Bun.write(join(fakes.tailscaleState, "serve.json"), "{}");
  await writeExecutable(
    join(fakes.bin, "tailscale"),
    tailscaleScript(fakes.tailscaleState),
  );
  await Bun.write(join(fakes.sbxState, "ls.json"), "[]");
  await Bun.write(join(fakes.sbxState, "usage"), "");
  await Bun.write(
    join(fakes.sbxState, "df.json"),
    '{"summaries":[],"containers":[],"volumes":[]}',
  );
  await writeExecutable(join(fakes.bin, "sbx"), sbxScript(fakes.sbxState));
  return fakes;
}
