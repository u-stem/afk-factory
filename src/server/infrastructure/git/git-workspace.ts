import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { basename, dirname, join, posix } from "node:path";

import type {
  BlobRead,
  GitWorkspace,
  MergeForResolution,
  SealMergeInput,
  TreeDiffEntry,
  TreeEntry,
  TreeFileRead,
} from "@/server/application/ports/git-workspace";
import { workClonePath } from "@/server/application/run-paths";
import { FACTORY_IDENTITY } from "@/server/domain/factory-identity";
import {
  type GitIdentity,
  parseGitIdentity,
} from "@/server/domain/git-identity";
import { showHiddenCharacters } from "@/server/domain/hidden-characters";
import { isSafeBranchName } from "@/server/domain/merge-commit";
import type { NameUse } from "@/server/domain/name-uses";
import { isFullName } from "@/server/domain/repository-name";
import {
  cloneDir,
  invalidRepositoryName,
} from "@/server/infrastructure/git/clone-path";
import {
  batchCheckInput,
  parseBlobSizes,
  parseNameUses,
  parseNumstat,
  parseRaw,
  parseSymlinkRecords,
  parseTreeFileEntry,
  splitNul,
  treeDiffEntries,
} from "@/server/infrastructure/git/diff-output";
import {
  isAtLeast,
  MERGE_TREE_WRITE_TREE_VERSION,
  parseGitVersion,
} from "@/server/infrastructure/git/git-version";
import {
  ISOLATED_GIT_ENV,
  writeIsolatedView,
} from "@/server/infrastructure/git/isolated-view";
import { parseBranchLog } from "@/server/infrastructure/git/log-output";
import { parseMergeTreeOutput } from "@/server/infrastructure/git/merge-tree-output";
import {
  CLONE_STALL_SECONDS,
  FACTORY_GIT_CONFIG,
  gitEnv,
  RECEIVE_STALL_SECONDS,
  receiveGitConfig,
} from "@/server/infrastructure/git/remote-auth";
import {
  copyObjects,
  originSetting,
  prepareWorkClone,
  requireSelfContained,
  writeSharedRefs,
} from "@/server/infrastructure/git/work-clone";
import {
  copyIndex,
  objectFormatOf,
  readHead,
  readRef,
  recordOf,
  settleRecord,
} from "@/server/infrastructure/git/worktree-record";
import { createKeyedLock } from "@/server/infrastructure/lock";
import { privateTemp } from "@/server/infrastructure/private-temp";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  type CappedCommandResult,
  type CommandOutcome,
  runCommandResult,
} from "@/server/infrastructure/process/spawn-command";
import { removeTree } from "@/server/infrastructure/remove-tree";

// bare で複製すると、origin のブランチが refs/heads に写るだけで、`refs/remotes/origin/` には何もできない。
// 通常の複製と同じ場所に、origin のブランチを写す対応。fetch のたびに明示して渡す。
const FETCH_REFSPEC = "+refs/heads/*:refs/remotes/origin/*";

// origin のブランチを写す先。複製の中で、origin の今の状態を表す。
const TRACKING_PREFIX = "refs/remotes/origin/";

// `git ls-remote --symref <url> HEAD` の出力。1行目が既定のブランチ、2行目がその SHA。
// origin が空か、HEAD がブランチを指していなければ、1行目が出ない。
const REMOTE_HEAD = /^ref: refs\/heads\/(.+)\tHEAD\n([0-9a-f]+)\tHEAD$/m;

const BRANCH_REF_PREFIX = "refs/heads/";

// `ls-remote` を1つ諦めるまでのミリ秒。ほかのコマンドの上限より短くする。
// 答えが小さいので、全体で切れる。複製のあるリポジトリの `sync` は、このコマンドで最初に origin と話すので、つながらない相手は、ここで分かる。
// 止まった転送の見張り(`receiveGitConfig`)は、TLS の握手の間は効かず、curl の接続の上限(300秒)まで待つため。
// TCP の接続の上限(macOS で75秒)より長くして、接続できないときは、git の理由の文を残す。
const LS_REMOTE_TIMEOUT_MS = 90_000;

// 複製の途中のフォルダの名前の、固定の後ろ。ここに `-<UUID>` を足して、複製ごとに別の名前にする。
// 後ろを足さない名前は、以前の版が使っていたもので、残っていれば消す。
const PARTIAL_SUFFIX = ".partial";

// 複製の設定ファイルに書く、自動の gc と保守を止める設定。
// 同じ複製を2本の実行が使っても、片方の gc が、もう片方の書き込みと重ならないようにする。
// 作業ごとの複製には、作るときに、同じ値を書く(`prepareWorkClone`)。
// 設定ファイルがシンボリックリンクなどに置き換えられていれば、リンク先に書かずに sync を失敗にする。
// ただし、確かめてから書くまでの間に置き換えられたときは、見抜かない。
// `include.path` や `includeIf`、worktree ごとの設定(`config.worktree`)で上書きされても、見抜かない。
const CLONE_MAINTENANCE_CONFIG: readonly (readonly [string, string])[] = [
  ["gc.auto", "0"],
  ["maintenance.auto", "false"],
];

// 複製の設定の錠(`config.lock`)が、ほかのプロセスと重なったときに、やり直す回数と、間のミリ秒。
// 同じ複製を使う、もう1本の実行の git が、設定を書いている最中でありうるため。
// 版によっては git も、錠を1秒ほど待ってから失敗するので、回数は少なくする。
const CONFIG_LOCK_ATTEMPTS = 3;
const CONFIG_LOCK_RETRY_MS = 100;
// 錠を作れない理由が何でも、git は `could not lock config file <path>: <理由>` と出す。
// 重なったときだけを見分けるため、末尾の理由(`EEXIST` の文)まで見る。権限の誤りなどは、待っても直らないので、やり直さない。
const CONFIG_LOCK_PREFIX = "could not lock config file";
const CONFIG_LOCK_HELD = ": File exists";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// 作業のフォルダの中のリポジトリ(サブモジュール)は、指すコミットだけを見る。
// 中のファイルまで見ると、git は、そのリポジトリの設定のフィルタを動かす。設定は、コマンドとエージェントが書ける。
const SHALLOW_SUBMODULES = "--ignore-submodules=dirty";

// 設定で差分を隠させたり、並べ替えさせたりしないための引数。
// `--ignore-submodules=none` は、`.gitmodules` の `ignore` と `diff.ignoreSubmodules` を効かせず、サブモジュールの変更を必ず出す。
// `-O/dev/null` は、`diff.orderFile` を効かせず、パスの名前の順に並べる。
// `--no-relative` は、`diff.relative` を効かせず、作業のフォルダの下のパスだけに絞らせない。
const DIFF_GUARDS = [
  "--ignore-submodules=none",
  "-O/dev/null",
  "--no-relative",
];

// 2つのコミットの差分を、unified diff の文で読む引数。
const UNIFIED_DIFF_ARGS = [
  "--no-color",
  "--no-renames",
  "--no-textconv",
  "--no-ext-diff",
  // 利用者の設定の `diff.noprefix` などに左右されず、`gh pr diff` と同じ接頭辞にする。
  "--src-prefix=a/",
  "--dst-prefix=b/",
  ...DIFF_GUARDS,
];

// ファイルの全体を文脈にする行数。CI のファイルの差分を読むのは、`CI_FILE_LARGE_BYTES`(512KiB)以下のファイルなので、その行数を超える。
const WHOLE_FILE_CONTEXT = 1_000_000;

// `--raw` の差分を読む引数。名前の変更を追わず、省略しない ID で出す。
function rawDiffArgs(from: string, to: string): string[] {
  return [
    "--raw",
    "-z",
    "--no-renames",
    "--no-abbrev",
    ...DIFF_GUARDS,
    from,
    to,
    "--",
  ];
}

type GitCall = {
  // bare の複製で動かすときの、その場所。
  readonly gitDir?: string;
  // `-c <名前>=<値>` で足す設定。複製と利用者の設定を読ませずに、動きを決めるときに使う。
  readonly config?: readonly string[];
  // worktree で動かすときの、その場所。
  readonly cwd?: string;
  readonly remote?: boolean;
  // 信頼しない木(レビューする PR の先頭)を扱うか。真なら、利用者とシステムの設定と属性を読ませない(`UNTRUSTED_GIT_ENV`)。
  // worktree(`cwd`)で動かすコマンドは、隣に印(`UNTRUSTED_MARKER`)があれば、この値を渡さなくても真になる。
  readonly untrusted?: boolean;
  // 標準入力に渡す文字列。
  readonly stdin?: string;
  readonly env?: Readonly<Record<string, string>>;
  // このコマンドを諦めるまでのミリ秒。省くと、`createGitWorkspace` の `timeoutMs`。
  readonly timeoutMs?: number;
  // 転送が止まったとみなすまでの秒。省くと、`createGitWorkspace` の `stallSeconds`。
  readonly stallSeconds?: number;
  // 標準出力の大きさの上限(バイト)。超えたら止めて、動かせなかったものとして扱う。省くと、上限を置かない。
  readonly maxStdoutBytes?: number;
};

// 作業のフォルダを扱うために、一時のリポジトリで動かす git の呼び出し。
type WorktreeCall = GitCall & { readonly gitDir: string };

// 信頼しない木を扱う git に渡す環境変数。
// PR の `.gitattributes` が、利用者の設定の textconv、filter、LFS の smudge の名前を指せば、git が、利用者の設定のコマンドを、PR の木に対して動かす。
// 利用者とシステムの設定を読ませず(`GIT_CONFIG_GLOBAL` と `GIT_CONFIG_SYSTEM` を空にする)、システムの属性も読ませない。
// 利用者の属性のファイルは、既定の場所にあれば読まれるので、設定の引数で空にする(`UNTRUSTED_GIT_CONFIG`)。LFS の smudge も、環境変数で止める。
// origin と話す認証は、引数の設定(`receiveGitConfig`)と gh の変数で渡るので、設定のファイルを読まなくても動く。
const UNTRUSTED_GIT_ENV: Readonly<Record<string, string>> = {
  ...ISOLATED_GIT_ENV,
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_LFS_SKIP_SMUDGE: "1",
};

const UNTRUSTED_GIT_CONFIG = ["core.attributesFile=/dev/null"];

// レビューの worktree の隣(実行のフォルダ)に置く印。この worktree で動かす git は、信頼しない木として扱う。
const UNTRUSTED_MARKER = "untrusted-worktree";

function untrustedMarker(worktree: string): string {
  return join(dirname(worktree), UNTRUSTED_MARKER);
}

type SyncResult = Awaited<ReturnType<GitWorkspace["sync"]>>;

type Failure = { readonly ok: false; readonly detail: string };

type Attempt = { readonly ok: true; readonly stdout: string } | Failure;

// コミットの SHA。SHA-1 か SHA-256 の小文字の16進だけを受ける。
const COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

// 引数をオプションと読ませないため、SHA の形だけを受ける。
function requireCommitSha(...shas: readonly string[]): void {
  for (const sha of shas) {
    if (!COMMIT_SHA.test(sha)) throw new Error(`invalid commit sha: ${sha}`);
  }
}

// 衝突の解消のマージ(`git merge-tree`)の動きを決める設定。
// 複製と利用者の設定は読まないので、既定がそのまま効く。版で既定が変わっても、結果が変わらないよう、明示する。
// 衝突の印は、2つの側だけを書く形(`merge`)にする。ディレクトリの名前の変更は、動かさず、衝突として知らせる。
const MERGE_CONFIG = [
  "merge.conflictStyle=merge",
  "merge.directoryRenames=conflict",
  "merge.renames=true",
  "merge.renormalize=false",
  "merge.renameLimit=7000",
];

// 衝突の解消の作業の起点(M0)の題。push しないコミットなので、決まった文にする。
const RESOLUTION_BASE_MESSAGE =
  "Merge the target into the head for the resolution of the conflict";

// 作業の起点(M0)の作者とコミッターと日時。M0 は push しない。
// 利用者の git の設定に左右されず、同じ入力から同じ SHA になるよう、ファクトリーの名前と決まった日時にする。
const RESOLUTION_BASE_ENV: Readonly<Record<string, string>> = {
  GIT_AUTHOR_NAME: FACTORY_IDENTITY.name,
  GIT_AUTHOR_EMAIL: FACTORY_IDENTITY.email,
  GIT_COMMITTER_NAME: FACTORY_IDENTITY.name,
  GIT_COMMITTER_EMAIL: FACTORY_IDENTITY.email,
  GIT_AUTHOR_DATE: "@0 +0000",
  GIT_COMMITTER_DATE: "@0 +0000",
};

// `git grep` で名前を探すときの、標準出力の上限(バイト)。
// よくある語ばかりを探しても、このリポジトリでは20 MB に届かない。1行に詰めた大きいファイルなどで、メモリと、読み解く時間が膨らむのを防ぐ。
const NAME_USES_MAX_BYTES = 32 * 1024 * 1024;

// 起動できなかったとき、止めたとき、出力が上限を超えたときを分けずに、undefined にする。
function finishedOutcome(
  result: CappedCommandResult,
): CommandOutcome | undefined {
  return typeof result === "string" ? undefined : result;
}

function failureDetail(
  subcommand: string,
  outcome: CommandOutcome | undefined,
): string {
  return outcome === undefined
    ? `git ${subcommand} could not run or did not finish`
    : `git ${subcommand} failed: ${outcome.stderr.trim()}`;
}

/**
 * 複製が他のリポジトリのオブジェクトを借りているときの、失敗の詳細。
 */
export const ALTERNATES_DETAIL =
  "the clone borrows objects from another repository (objects/info/alternates)";

/**
 * 複製が、`objects/info/alternates` で他のリポジトリのオブジェクトを借りているかを返す。
 *
 * ファクトリーは複製に alternates を作らない。あれば、エージェントか setup のコマンドが置いたもの。
 * 指す先のないシンボリックリンクも、置かれたものとして数える。
 * そのため、リンクをたどる `existsSync` ではなく、リンク自体を見る `lstatSync` で確かめる。
 *
 * @param gitDir bare の複製のフォルダ(`--git-common-dir` の値)。
 */
export function hasAlternates(gitDir: string): boolean {
  try {
    lstatSync(join(gitDir, "objects", "info", "alternates"));
    return true;
  } catch {
    return false;
  }
}

const CONFIG_NOT_FILE_DETAIL =
  "the config of the clone is not a regular file (a symlink or something else)";

// リンクをたどらずに、ふつうのファイルかを見る。ないときも偽にする。
function isPlainFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

// 索引の項目の上のフォルダが、リンクに替わっているか。git は、そういう項目を、消えたものとして扱う。
function isBehindLink(worktree: string, item: string): boolean {
  const parent = dirname(item);
  if (parent === ".") return false;
  return (
    lstatSync(join(worktree, parent)).isSymbolicLink() ||
    isBehindLink(worktree, parent)
  );
}

// 設定の錠を、ほかのプロセスが持っていたために書けなかったかを、git の標準エラーの行から見分ける。
function lockHeld(detail: string): boolean {
  return detail
    .split("\n")
    .some(
      (line) =>
        line.includes(CONFIG_LOCK_PREFIX) && line.includes(CONFIG_LOCK_HELD),
    );
}

// `git ls-tree` の項目の mode から、種類を決める。木は `-r` で開くので来ない。
function entryKind(mode: string | undefined): TreeEntry["kind"] {
  if (mode === "120000") return "symlink";
  return mode === "160000" ? "submodule" : "file";
}

// `git for-each-ref --format='%(objectname) %(refname)'` の出力を、参照の名前から SHA への表にする。
// 参照の名前には、空白も改行も入らない。
function parseRefs(stdout: string): Map<string, string> {
  const refs = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    const space = line.indexOf(" ");
    if (space !== -1) refs.set(line.slice(space + 1), line.slice(0, space));
  }
  return refs;
}

// `git update-ref --stdin` に渡す、参照の変更の行。`from` を `to` に揃える。消す行と書く行を分けて返す。
function refChanges(
  from: ReadonlyMap<string, string>,
  to: ReadonlyMap<string, string>,
): { readonly deletes: string; readonly updates: string } {
  const updates: string[] = [];
  for (const [ref, sha] of to) {
    if (from.get(ref) !== sha) updates.push(`update ${ref} ${sha}\n`);
  }
  const deletes: string[] = [];
  for (const ref of from.keys()) {
    if (!to.has(ref)) deletes.push(`delete ${ref}\n`);
  }
  return { deletes: deletes.join(""), updates: updates.join("") };
}

/**
 * ファクトリー専用の複製と worktree を、git で扱う `GitWorkspace` を作る。
 *
 * git の環境は `childEnv` で組み立て、`GIT_TERMINAL_PROMPT=0` で入力を待たせない。
 * どのコマンドでも、複製のフックと fsmonitor、自動の保守を動かさない(`FACTORY_GIT_CONFIG`)。
 * origin と話すコマンドには、gh のログインに要る変数も渡す。clone と fetch には、利用者の gh のログインが要るため。
 * origin と話す `sync` は、複製の設定を読ませない。エージェントが複製の設定を書き換えられるため。
 * 複製の `remote.origin.url` や `url.<x>.insteadOf`、`core.askPass`、`include.path`、`protocol.ext.allow` などで、
 * 通信の行き先を変えられたり、gh のログインを持ったまま任意のコマンドを動かされたりしないようにする。
 * そこで、ファクトリーが作る空の bare リポジトリ(一時フォルダ)から、明示した URL で ls-remote と fetch を動かす。
 * 一時のリポジトリには、複製のオブジェクトの置き場を使わせ、取り込むオブジェクトは複製に直接入れる。
 * 取り込んだ参照だけを、認証のない `update-ref` で複製の `refs/remotes/origin/` に写す。
 * 祖先の確かめ、共通の祖先、範囲のコミットの一覧は、複製のオブジェクトだけを借りる、参照のない一時のリポジトリで読む(`writeIsolatedView`)。
 * 複製の `info/grafts`、`shallow`、commit-graph、置き換えのオブジェクトを、エージェントが書いて、履歴を偽れるため。
 * 複製で動かすほかの git にも、commit-graph と graft のファイルは読ませない(`FACTORY_GIT_CONFIG` と `gitEnv`)。
 * 複製に `objects/info/alternates` があれば、sync を失敗にする。
 * ファクトリーが書き換える git の設定は、複製の `gc.auto` と `maintenance.auto` だけである(`CLONE_MAINTENANCE_CONFIG`)。
 * sync のたびに、値が違えば書き直す。新しい複製にも今ある複製にも書き、複製の設定で書き換えられても次の sync で戻す。
 * include や worktree ごとの設定での上書きは、見抜かない。
 * 書けなければ、sync を失敗にする。自動の gc が、ほかの実行の書き込みと重なりうるまま進めないため。
 * `owner/name` の形でない `fullName` は、`sync` では失敗として返し、ほかでは例外を投げる。
 *
 * 同じ複製を書き換える短い手順は、複製ごとの錠で1つずつ流す。
 * - 最初の複製の最後の名前の変更
 * - `sync` が、取り込んだ参照を複製に写す `update-ref`
 * - 前の版が共有の複製に作った、worktree とブランチの削除
 * worktree を作る手順と消す手順は、錠を取らない。作業ごとの複製だけを書き換えるため。
 * 錠の鍵は、複製のパスを小文字にしたもの。大文字小文字を区別しないファイルシステムで、同じフォルダを指す名前を、同じ鍵にするため。
 * 違う複製は待ち合わせない。手順が失敗しても、錠は放す。
 * clone、`ls-remote`、fetch のように、時間のかかる通信は、錠の外で動かす。
 * 錠は再入できない。錠を持つ手順の中で、同じ複製の錠をもう一度取らない。
 * 着手の確かめなどの錠(`main.ts` の `gitTurn`)と併せて取るときは、`gitTurn` が先、この錠が後。
 *
 * @param options `reposDir` は複製を置くフォルダ。複製は `<reposDir>/<owner>/<name>.git` に置く。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを git に写す。
 *   `timeoutMs` は、git のコマンドを1つ諦めるまでのミリ秒。
 *   `stallSeconds` は、fetch と `ls-remote` の転送が止まったとみなすまでの秒。省くと `RECEIVE_STALL_SECONDS`。テストは短くする。
 *   `cloneStallSeconds` は、最初の複製の同じ秒。省くと `CLONE_STALL_SECONDS`。テストは短くする。
 *   `lsRemoteTimeoutMs` は、`ls-remote` を諦めるまでのミリ秒。省くと `LS_REMOTE_TIMEOUT_MS`。`timeoutMs` より長くはならない。
 *   `cloneUrl` は `owner/name` から複製の元の URL を作る。省くと GitHub の HTTPS の URL。テストは一時フォルダを指す。
 *   `registry` があれば、動いている git を登録し、`stopAll` で止められるようにする。
 * @returns git の ports。
 */
export function createGitWorkspace(options: {
  readonly reposDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly stallSeconds?: number;
  readonly cloneStallSeconds?: number;
  readonly lsRemoteTimeoutMs?: number;
  readonly cloneUrl?: (fullName: string) => string;
  readonly registry?: ProcessRegistry;
}): GitWorkspace {
  const cloneUrl =
    options.cloneUrl ??
    ((fullName: string) => `https://github.com/${fullName}.git`);
  const clonePath = (fullName: string) => cloneDir(options.reposDir, fullName);
  const stallSeconds = options.stallSeconds ?? RECEIVE_STALL_SECONDS;
  const cloneStallSeconds = options.cloneStallSeconds ?? CLONE_STALL_SECONDS;
  const lsRemoteTimeoutMs = Math.min(
    options.timeoutMs,
    options.lsRemoteTimeoutMs ?? LS_REMOTE_TIMEOUT_MS,
  );

  // bare の複製は `--git-dir` で指す。作業のフォルダの git の文脈に左右されないよう、cwd は一時フォルダにする。
  // LC_ALL=C は、見分けに使う標準エラーの文言を、訳させないため。
  function gitResult(
    subcommand: string,
    args: readonly string[],
    call: GitCall,
  ): Promise<CappedCommandResult> {
    const untrusted =
      call.untrusted === true ||
      (call.cwd !== undefined && existsSync(untrustedMarker(call.cwd)));
    return runCommandResult(
      [
        "git",
        ...(call.gitDir === undefined ? [] : [`--git-dir=${call.gitDir}`]),
        ...FACTORY_GIT_CONFIG,
        ...(untrusted ? UNTRUSTED_GIT_CONFIG : [])
          .concat(call.config ?? [])
          .flatMap((setting) => ["-c", setting]),
        ...(call.remote === true
          ? receiveGitConfig(call.stallSeconds ?? stallSeconds)
          : []),
        subcommand,
        ...args,
      ],
      {
        cwd: call.cwd ?? privateTemp(),
        env: gitEnv(options.env, call.remote === true, {
          // 複製の replace ref で、読む内容を差し替えさせない。push するのは本物の内容のため。
          GIT_NO_REPLACE_OBJECTS: "1",
          // 足りないオブジェクトを取りに行かせない。行く先と、動かすコマンドを、複製の設定が決めるため。
          GIT_NO_LAZY_FETCH: "1",
          ...(untrusted ? UNTRUSTED_GIT_ENV : {}),
          ...call.env,
        }),
        timeoutMs: call.timeoutMs ?? options.timeoutMs,
        maxStdoutBytes: call.maxStdoutBytes,
        registry: options.registry,
        ...(call.stdin === undefined ? {} : { stdin: call.stdin }),
      },
    );
  }

  async function git(
    subcommand: string,
    args: readonly string[],
    call: GitCall,
  ): Promise<CommandOutcome | undefined> {
    return finishedOutcome(await gitResult(subcommand, args, call));
  }

  async function attempt(
    subcommand: string,
    args: readonly string[],
    call: GitCall,
  ): Promise<Attempt> {
    const outcome = await git(subcommand, args, call);
    return outcome?.exitCode === 0
      ? { ok: true, stdout: outcome.stdout }
      : { ok: false, detail: failureDetail(subcommand, outcome) };
  }

  // 失敗を例外にする。ports の約束で、思わぬ失敗は呼ぶ側に投げる。
  async function must(
    subcommand: string,
    args: readonly string[],
    call: GitCall,
  ): Promise<string> {
    const result = await attempt(subcommand, args, call);
    if (!result.ok) throw new Error(result.detail);
    return result.stdout;
  }

  // blob の中身を、BOM を残して読む。
  // 出力の復号は、先頭の BOM だけを落とす。`--batch` は、中身の前に1行を書き、後ろに改行を足すので、中身の BOM が残る。
  async function blobWithBom(gitDir: string, oid: string): Promise<string> {
    const stdout = await must("cat-file", ["--batch"], {
      gitDir,
      stdin: batchCheckInput([oid]),
    });
    // `blob` を名指しする読み方と違い、ほかの種類も読めてしまうので、確かめる。
    if (!stdout.startsWith(`${oid} blob `)) {
      throw new Error(`not a blob: ${oid}`);
    }
    return stdout.slice(stdout.indexOf("\n") + 1, -1);
  }

  // blob を、バイト数の上限を確かめてから読む。NUL を含めばバイナリ。
  async function readBlobAt(
    gitDir: string,
    oid: string,
    maxBytes: number,
    keepBom = false,
  ): Promise<BlobRead> {
    const size = Number(
      (await must("cat-file", ["-s", oid], { gitDir })).trim(),
    );
    if (size > maxBytes) return { kind: "too_large" };
    const text = keepBom
      ? await blobWithBom(gitDir, oid)
      : await must("cat-file", ["blob", oid], { gitDir });
    return text.includes("\0") ? { kind: "binary" } : { kind: "text", text };
  }

  // 0 以外で終わることを答えとして扱うコマンドのために、動かせなかったときだけを例外にする。
  async function finished(
    subcommand: string,
    args: readonly string[],
    call: GitCall,
  ): Promise<CommandOutcome> {
    const outcome = await git(subcommand, args, call);
    if (outcome === undefined) {
      throw new Error(failureDetail(subcommand, outcome));
    }
    return outcome;
  }

  // 既にないことを表す標準エラー(`gone`)で終わったときだけ、0 以外の終わりを許す。
  async function unlessGone(
    subcommand: string,
    args: readonly string[],
    call: GitCall,
    gone: string,
  ): Promise<void> {
    const outcome = await finished(subcommand, args, call);
    if (outcome.exitCode !== 0 && !outcome.stderr.includes(gone)) {
      throw new Error(failureDetail(subcommand, outcome));
    }
  }

  // 複製ごとの錠。鍵は複製のパスの小文字(大文字小文字を区別しないファイルシステムで、同じフォルダを指す名前を、同じ鍵にする)。
  // 再入できない。錠の中で、同じ複製の錠をもう一度取らない。
  const cloneLock = createKeyedLock();
  const underCloneLock = <T>(
    repo: string,
    task: () => Promise<T>,
  ): Promise<T> => cloneLock(repo.toLowerCase(), task);

  // 複製の途中のフォルダ。ほかの複製が使っているものを、残り物と取り違えて消さないために覚える。
  // 錠の鍵と同じく、パスを小文字にして比べる。大文字小文字を区別しないファイルシステムで、`Owner/name` と `owner/name` が同じフォルダを指すため。
  // 動いているフォルダを覚えるのは、このプロセスだけでよい。同じデータのフォルダを、2つのサーバーのプロセスが使うことはない(`database-lock.ts` が防ぐ)。
  const partialsInUse = new Set<string>();

  // 前に止まった複製の、途中のフォルダを消す。以前の版の固定の名前と、UUID を足した名前を消す。
  // 動いている複製のものは残す。
  function removeLeftoverPartials(repo: string): void {
    rmSync(`${repo}${PARTIAL_SUFFIX}`, { recursive: true, force: true });
    const parent = dirname(repo);
    if (!existsSync(parent)) return;
    const prefix = `${basename(repo)}${PARTIAL_SUFFIX}-`.toLowerCase();
    for (const name of readdirSync(parent)) {
      const path = join(parent, name);
      if (
        name.toLowerCase().startsWith(prefix) &&
        UUID.test(name.slice(prefix.length).toLowerCase()) &&
        !partialsInUse.has(path.toLowerCase())
      ) {
        rmSync(path, { recursive: true, force: true });
      }
    }
  }

  // 途中で止まった複製を、できあがった複製と取り違えないよう、隣の一時フォルダに複製してから名前を変える。
  // 一時フォルダは、複製ごとに別の名前にする。同じ複製を同時に頼まれても、互いの途中のフォルダを壊さないため。
  // 名前の変更だけを錠の中で行う。そのとき複製がもうあれば、自分のものは捨てて、成功にする。
  // 錠が守るのは、ほかの錠の中の手順(worktree の操作と `sync` の参照の書き込み)との重なりだけである。
  // 複製があるかの確かめと名前の変更の間には、`await` がない。同じプロセスの2つの呼び出しは、錠がなくても、その間に割り込めない。
  async function cloneInto(fullName: string, repo: string): Promise<Attempt> {
    removeLeftoverPartials(repo);
    const partial = `${repo}${PARTIAL_SUFFIX}-${crypto.randomUUID()}`;
    partialsInUse.add(partial.toLowerCase());
    try {
      const cloned = await attempt(
        "clone",
        ["--bare", "--quiet", "--", cloneUrl(fullName), partial],
        { remote: true, stallSeconds: cloneStallSeconds },
      );
      if (!cloned.ok) return cloned;
      return await underCloneLock(repo, async (): Promise<Attempt> => {
        if (existsSync(repo)) return cloned;
        try {
          renameSync(partial, repo);
        } catch (error) {
          return {
            ok: false,
            detail: `could not move the clone into place: ${String(error)}`,
          };
        }
        return cloned;
      });
    } finally {
      partialsInUse.delete(partial.toLowerCase());
      // 消せなくても、複製の答えは変えない。残ったものは、次の複製が残り物として消す。
      try {
        rmSync(partial, { recursive: true, force: true });
      } catch {
        // 置き場が書けないときなど。
      }
    }
  }

  // 複製の設定ファイルだけを `--file` で読み書きする。複製の設定の `include.path` などを読ませないため。
  // 値が既に同じなら書かない。同じ値を書き直して、設定の錠をむだに取らないため。
  // ほかの錠の中の手順(worktree の追加など)も設定を書きうるので、複製の錠の中で動かす。
  // 設定の錠がほかのプロセスと重なったときは、少し待ってやり直す。
  // 設定ファイルがふつうのファイルでなければ、失敗にする。`--file` はシンボリックリンクをたどり、複製の外のファイルに書くため。
  // 呼ぶ側は、一時フォルダを作れたことを確かめてから呼ぶ。git の cwd(`privateTemp()`)がないと、git を動かせないため。
  async function stopCloneMaintenance(repo: string): Promise<Attempt> {
    const file = join(repo, "config");
    return underCloneLock(repo, async (): Promise<Attempt> => {
      if (!isPlainFile(file)) {
        return {
          ok: false,
          detail: `could not turn off automatic maintenance in the clone: ${CONFIG_NOT_FILE_DETAIL}`,
        };
      }
      for (const [key, value] of CLONE_MAINTENANCE_CONFIG) {
        const current = await git(
          "config",
          ["--file", file, "--get-all", key],
          {},
        );
        if (current?.exitCode === 0 && current.stdout === `${value}\n`) {
          continue;
        }
        const written = await writeConfig(file, key, value);
        if (!written.ok) {
          return {
            ok: false,
            detail: `could not turn off automatic maintenance in the clone: ${written.detail}`,
          };
        }
      }
      return { ok: true, stdout: "" };
    });
  }

  async function writeConfig(
    file: string,
    key: string,
    value: string,
  ): Promise<Attempt> {
    for (let tries = 1; ; tries++) {
      const written = await attempt(
        "config",
        ["--file", file, "--replace-all", key, value],
        {},
      );
      if (
        written.ok ||
        tries >= CONFIG_LOCK_ATTEMPTS ||
        !lockHeld(written.detail)
      ) {
        return written;
      }
      await Bun.sleep(CONFIG_LOCK_RETRY_MS);
    }
  }

  // 取り込むオブジェクトを、複製に直接入れる。参照は一時のリポジトリに置く。
  function intoClone(repo: string): Record<string, string> {
    return { GIT_OBJECT_DIRECTORY: join(repo, "objects") };
  }

  // 一時のリポジトリのフォルダを作って `run` に渡し、終わったら消す。
  // 呼ぶ側(`sync` と `pullRequestCommits`)は例外を投げない約束なので、一時フォルダを作れないときも失敗として返す。
  async function inScratch<T>(
    run: (scratch: string) => Promise<T | Failure>,
  ): Promise<T | Failure> {
    let scratch: string;
    try {
      scratch = mkdtempSync(join(privateTemp(), "afk-sync-"));
    } catch (error) {
      return {
        ok: false,
        detail: `could not create a temporary folder: ${String(error)}`,
      };
    }
    try {
      return await run(scratch);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  // 複製のオブジェクトだけを借りる、見るためのリポジトリ(`writeIsolatedView`)を一時のフォルダに作って `run` に渡し、終わったら消す。
  // `run` は、そのリポジトリで動かす git に `ISOLATED_GIT_ENV` を渡し、コミットを SHA だけで指す。見るためのリポジトリには参照がない。
  async function inView<T>(
    fullName: string,
    run: (view: string) => Promise<T>,
  ): Promise<T> {
    const repo = clonePath(fullName);
    const work = mkdtempSync(join(privateTemp(), "afk-view-"));
    try {
      const view = join(work, "view.git");
      writeIsolatedView(view, repo);
      return await run(view);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  // 共有の複製と同じオブジェクトの形式で、空の bare リポジトリを作る。
  // 利用者の設定の `init.defaultObjectFormat` に従うと、複製のオブジェクトと参照を扱えないことがあるため。
  async function initLike(repo: string, folder: string): Promise<Attempt> {
    const objectFormat = await attempt("rev-parse", ["--show-object-format"], {
      gitDir: repo,
    });
    if (!objectFormat.ok) return objectFormat;
    return initBare(objectFormat.stdout.trim(), folder);
  }

  // 空の bare リポジトリを作る。
  function initBare(objectFormat: string, folder: string): Promise<Attempt> {
    // `--template=` で、利用者の設定のテンプレートを写さない。テンプレートはフックを含みうるため。
    return attempt(
      "init",
      [
        "--quiet",
        "--bare",
        "--template=",
        `--object-format=${objectFormat}`,
        folder,
      ],
      // 参照は、ファイルで持つ。利用者の設定が別の形を選ぶと、`packed-refs` に書いた参照を、git が読まないため。
      { config: ["init.defaultRefFormat=files"] },
    );
  }

  // 作業ごとの複製に、オブジェクトと、origin のブランチとタグの参照と、既定のブランチを、共有の複製から写す。
  // 参照を写すのは、コマンドとエージェントが、`origin/main` などと比べるため。
  // 参照を先に読む。写している間に、ほかの実行の `sync` が足した参照を写すと、オブジェクトが足りないことがあるため。
  async function copyShared(repo: string, workClone: string): Promise<void> {
    const head = await must("symbolic-ref", ["HEAD"], { gitDir: repo });
    const localDefault = head.trim();
    const copied = [TRACKING_PREFIX, "refs/tags/"];
    const refs = parseRefs(
      await must(
        "for-each-ref",
        ["--format=%(objectname) %(refname)", ...copied],
        { gitDir: repo },
      ),
    );
    // 共有の複製の、既定のブランチのローカルの参照は、最初の複製のときのままで古い。origin の先頭に揃える。
    const tip = refs.get(
      localDefault.replace(BRANCH_REF_PREFIX, TRACKING_PREFIX),
    );
    if (tip !== undefined) refs.set(localDefault, tip);
    await copyObjects(repo, workClone);
    await writeSharedRefs(workClone, refs, [...copied, localDefault]);
  }

  // 作業ごとの複製を、新しく作る。前のものがあれば、消してから作る。
  async function makeWorkClone(
    fullName: string,
    path: string,
  ): Promise<string> {
    const repo = clonePath(fullName);
    const workClone = workClonePath(path);
    await rm(workClone, { recursive: true, force: true });
    const made = await initLike(repo, workClone);
    if (!made.ok) throw new Error(made.detail);
    prepareWorkClone(workClone, cloneUrl(fullName));
    await copyShared(repo, workClone);
    return workClone;
  }

  // 作業のフォルダと、その複製を、新しく作る。作れなければ、複製も残さない。
  async function addWorktree(
    fullName: string,
    path: string,
    branch: string,
    sha: string,
    untrusted: boolean,
  ): Promise<CommandOutcome> {
    let made = false;
    try {
      const workClone = await makeWorkClone(fullName, path);
      const outcome = await finished(
        "worktree",
        ["add", "--quiet", "-B", branch, "--", path, sha],
        { gitDir: workClone, untrusted },
      );
      made = outcome.exitCode === 0;
      return outcome;
    } finally {
      if (!made) {
        await rm(workClonePath(path), { recursive: true, force: true });
      }
    }
  }

  // 作業のフォルダと、その複製が、両方残っているか。前の版が作った作業のフォルダには、複製がない。
  // 作業のフォルダには、複製を指す `.git` のファイルがある。フォルダごと消されていれば、ない。
  function hasOwnClone(path: string): boolean {
    return existsSync(join(path, ".git")) && existsSync(workClonePath(path));
  }

  // 作業ごとの複製から、コミットを共有の複製に取り込む。
  // git は、受け取った中身から ID を計算し直すので、作業のコマンドが中身を偽っても、偽ったものは入らず、足りないものとして失敗する。
  // 作業ごとの複製の設定、graft、commit-graph は、読むためのリポジトリを通して、git に読ませない。
  // 取り込んだコミットの SHA を返す。`sha` がタグなら、その先のコミットである。読めなければ、何もせずに undefined を返す。
  async function takeIn(
    fullName: string,
    path: string,
    sha: string,
  ): Promise<string | undefined> {
    const repo = clonePath(fullName);
    const workClone = workClonePath(path);
    const work = mkdtempSync(join(privateTemp(), "afk-take-"));
    try {
      const view = join(work, "view.git");
      writeIsolatedView(view, workClone);
      const commit = await commitIn(view, sha);
      if (commit === undefined) return undefined;
      mkdirSync(join(view, "refs", "heads"));
      writeFileSync(join(view, "refs", "heads", "main"), `${commit}\n`);
      await must(
        "fetch",
        [
          "--quiet",
          "--no-tags",
          "--no-write-fetch-head",
          "--no-auto-maintenance",
          "--",
          view,
          "refs/heads/main",
        ],
        { gitDir: repo, config: ["fetch.fsckObjects=true"] },
      );
      return commit;
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  // 一時のリポジトリを、複製と同じオブジェクトの形式で作り、複製の参照を写す。
  async function prepareScratch(
    scratch: string,
    repo: string,
  ): Promise<{ readonly ok: true } | Failure> {
    const init = await initLike(repo, scratch);
    if (!init.ok) return init;
    // fetch は、持っている参照を手がかりに、足りないものだけを受け取る。
    // 複製の参照を一時のリポジトリに写してから fetch しないと、毎回すべてを受け取り直す。
    const known = await attempt(
      "for-each-ref",
      ["--format=%(objectname) %(refname)", "refs/heads/", TRACKING_PREFIX],
      { gitDir: repo },
    );
    if (!known.ok) return known;
    const before = parseRefs(known.stdout);
    if (before.size > 0) {
      const seeded = await attempt("update-ref", ["--stdin"], {
        gitDir: scratch,
        env: intoClone(repo),
        stdin: refChanges(new Map(), before).updates,
      });
      if (!seeded.ok) return seeded;
    }
    return { ok: true };
  }

  // 一時のリポジトリから、明示した URL で、`refspec` の参照を取り込む。オブジェクトは複製に直接入れる。
  // タグは写さない。自動の保守は、設定で止めたうえで、引数でも止める(理由は `FACTORY_GIT_CONFIG`)。
  function fetchThrough(
    scratch: string,
    repo: string,
    url: string,
    refspec: string,
    prune: boolean,
    untrusted = false,
  ): Promise<Attempt> {
    return attempt(
      "fetch",
      [
        ...(prune ? ["--prune"] : []),
        "--quiet",
        "--no-tags",
        "--no-write-fetch-head",
        "--no-auto-maintenance",
        "--",
        url,
        refspec,
      ],
      {
        gitDir: scratch,
        remote: true,
        env: intoClone(repo),
        // 信頼しない木を取り込むときは、壊れたオブジェクトを複製に入れない(`fetch.fsckObjects`)。
        ...(untrusted ? { untrusted, config: ["fetch.fsckObjects=true"] } : {}),
      },
    );
  }

  // `sync` の fetch ごとに、1つずつ増やす番号。fetch の直前に振る。
  let fetchStarts = 0;

  // 複製ごとに、追跡の参照を書き終えた `sync` のうち、最も後に fetch を始めたものの番号。鍵は、錠と同じ。
  const newestWrittenFetch = new Map<string, number>();

  // 複製の追跡の参照を、`fetched` に揃える。複製の錠の中で呼ぶ。
  // 複製の参照は、この中で読み直す。fetch の前に読んだ参照は、その間にほかの `sync` が書き換えうるため。
  // 後に fetch を始めた `sync` が、すでに書き終えていれば、書かずに成功にする。
  // 先に始めた fetch は、origin の古い状態を持つので、書くと、後の `sync` が足した参照を消して、古い状態に戻すため。
  // 成功なら undefined、失敗なら失敗を返す。
  async function writeTrackingRefs(
    repo: string,
    fetched: ReadonlyMap<string, string>,
    start: number,
  ): Promise<Failure | undefined> {
    const key = repo.toLowerCase();
    if ((newestWrittenFetch.get(key) ?? 0) > start) return undefined;
    const current = await attempt(
      "for-each-ref",
      ["--format=%(objectname) %(refname)", TRACKING_PREFIX],
      { gitDir: repo },
    );
    if (!current.ok) return current;
    const changes = refChanges(parseRefs(current.stdout), fetched);
    // 消す参照は、書く参照より先に、別の呼び出しで消す。`fetch --prune` と同じ順。
    // 1つの呼び出しでは、origin が `a` を消して `a/b` を作ったとき、`a` があるために `a/b` を作れない。
    for (const stdin of [changes.deletes, changes.updates]) {
      if (stdin === "") continue;
      const moved = await attempt("update-ref", ["--stdin"], {
        gitDir: repo,
        stdin,
      });
      if (!moved.ok) return moved;
    }
    newestWrittenFetch.set(key, start);
    return undefined;
  }

  // 一時のリポジトリで origin と話し、既定のブランチの SHA と、origin のブランチを複製に写す。
  // `branch` があれば、その先頭も返す。複製の参照ではなく、fetch の結果(一時のリポジトリの参照)から読む。
  // 複製の参照は、残ったプロセスが書き換えられるため、判断の根拠にしない。
  async function mirrorThrough(
    scratch: string,
    fullName: string,
    repo: string,
    branch: string | undefined,
  ): Promise<SyncResult> {
    const url = cloneUrl(fullName);
    const prepared = await prepareScratch(scratch, repo);
    if (!prepared.ok) return prepared;
    // fetch の前に、既定のブランチとその SHA を読む。
    // 間に origin が進んでも、fetch はその SHA を含む新しい状態を取り込むので、SHA のコミットは複製に入る。
    // 先に fetch すると、その後に進んだ origin の SHA を返し、複製にないコミットを指してしまう。
    const head = await attempt("ls-remote", ["--symref", url, "HEAD"], {
      gitDir: scratch,
      remote: true,
      timeoutMs: lsRemoteTimeoutMs,
    });
    if (!head.ok) return head;
    const match = REMOTE_HEAD.exec(head.stdout);
    if (match?.[1] === undefined || match[2] === undefined) {
      return { ok: false, detail: "origin has no default branch", empty: true };
    }
    // 番号は、取り込む中身が決まる fetch の直前に取る。最初の複製などの長い手順より前に取ると、新しい中身に古い番号が付く。
    fetchStarts += 1;
    const start = fetchStarts;
    // 写す参照は `refs/remotes/origin/` だけにする。
    const fetched = await fetchThrough(scratch, repo, url, FETCH_REFSPEC, true);
    if (!fetched.ok) return fetched;
    const now = await attempt(
      "for-each-ref",
      ["--format=%(objectname) %(refname)", TRACKING_PREFIX],
      { gitDir: scratch },
    );
    if (!now.ok) return now;
    const fetchedRefs = parseRefs(now.stdout);
    const written = await underCloneLock(repo, () =>
      writeTrackingRefs(repo, fetchedRefs, start),
    );
    if (written !== undefined) return written;
    const branchHead =
      branch === undefined
        ? undefined
        : fetchedRefs.get(`${TRACKING_PREFIX}${branch}`);
    return {
      ok: true,
      defaultBranch: match[1],
      sha: match[2],
      ...(branchHead === undefined ? {} : { branchHead }),
    };
  }

  // 利用者自身の git の名前とメールアドレスを、利用者の設定(`--global`)だけから読む。
  // 複製の設定は読まない。エージェントが複製に書けるため。
  // `--global` は、利用者の設定のファイルを読み、`includeIf` と `include` が指す別のファイルは読まない(`--no-includes`)。
  // どちらかがないか、受けない形なら、マージのコミットの作者を決められないので、例外にする。
  async function readIdentity(): Promise<GitIdentity> {
    const readKey = async (key: string): Promise<string> => {
      const result = await attempt(
        "config",
        ["--global", "--no-includes", "--get", key],
        {},
      );
      return result.ok ? result.stdout : "";
    };
    const identity = parseGitIdentity(
      await readKey("user.name"),
      await readKey("user.email"),
    );
    if (identity === undefined) {
      throw new Error(
        "the git name or email of the user is not set or not usable (user.name and user.email in the global git config)",
      );
    }
    return identity;
  }

  // 複製のオブジェクトを読み書きする、参照のない一時のリポジトリで動かす git の呼び出し。
  // オブジェクトは複製に直接書く(`intoClone`)。一時のリポジトリは、終わったら消えるため。
  // 複製が他のリポジトリのオブジェクトを借りていれば、書かない(`sync` と同じ理由)。
  function writingCall(repo: string, view: string): GitCall {
    if (hasAlternates(repo)) throw new Error(ALTERNATES_DETAIL);
    return { gitDir: view, env: { ...ISOLATED_GIT_ENV, ...intoClone(repo) } };
  }

  async function mergeForResolution(
    fullName: string,
    head: string,
    target: string,
  ): Promise<MergeForResolution> {
    requireCommitSha(head, target);
    const repo = clonePath(fullName);
    return inView(fullName, async (view) => {
      const call = writingCall(repo, view);
      // 衝突の印の名前は、引数の名前である。ブランチの名前ではなく、SHA を渡して、SHA にする。
      const merged = await finished(
        "merge-tree",
        ["--write-tree", "-z", head, target],
        { ...call, config: MERGE_CONFIG },
      );
      // 衝突なしなら 0、衝突があれば 1 で終わる。ほかの終わりは、git の失敗である。
      // 複製にないコミットや、コミットでない引数も 1 で終わるが、そのときの標準出力は空である。衝突は、必ず木の ID を出す。
      const failed =
        (merged.exitCode !== 0 && merged.exitCode !== 1) ||
        (merged.exitCode === 1 && merged.stdout === "");
      if (failed) throw new Error(failureDetail("merge-tree", merged));
      const output = parseMergeTreeOutput(merged.stdout, merged.exitCode === 0);
      if (output.kind === "unsupported") return output;
      const mergeCommit = (
        await must(
          "commit-tree",
          [
            "-p",
            head,
            "-p",
            target,
            "-m",
            RESOLUTION_BASE_MESSAGE,
            output.tree,
          ],
          { ...call, env: { ...call.env, ...RESOLUTION_BASE_ENV } },
        )
      ).trim();
      requireCommitSha(mergeCommit);
      return output.kind === "clean"
        ? { kind: "clean", mergeCommit }
        : { kind: "conflicts", mergeCommit, conflicts: output.conflicts };
    });
  }

  async function sealMerge(
    fullName: string,
    input: SealMergeInput,
  ): Promise<string> {
    const { head, previousHead, target, defaultBranch, branch, signature, at } =
      input;
    requireCommitSha(head, previousHead, target);
    // 題に書く名前は、引数にも題にも入る。オプションや式と読み違えない形に絞る。
    for (const name of [defaultBranch, branch]) {
      if (!isSafeBranchName(name))
        throw new Error(`invalid branch name: ${name}`);
    }
    if (!Number.isFinite(at.getTime()) || at.getTime() < 0) {
      throw new Error(`invalid date: ${String(at.getTime())}`);
    }
    const identity = parseGitIdentity(input.author.name, input.author.email);
    if (identity === undefined) throw new Error("invalid author of the merge");
    const repo = clonePath(fullName);
    const date = `@${Math.floor(at.getTime() / 1000)} +0000`;
    return inView(fullName, async (view) => {
      const call = writingCall(repo, view);
      const headTree = (
        await must("rev-parse", ["--verify", `${head}^{tree}`], call)
      ).trim();
      const sealed = (
        await must(
          "commit-tree",
          [
            "-p",
            previousHead,
            "-p",
            target,
            // 題と署名は、別の `-m` で渡す。段落として、間に空の行が入る。
            // 日時と作者のほか、題と署名も、入力だけで決まる。同じ入力から同じ SHA になる。
            "-m",
            `Merge branch '${defaultBranch}' into ${branch}`,
            "-m",
            signature,
            headTree,
          ],
          {
            ...call,
            env: {
              ...call.env,
              GIT_AUTHOR_NAME: identity.name,
              GIT_AUTHOR_EMAIL: identity.email,
              GIT_COMMITTER_NAME: identity.name,
              GIT_COMMITTER_EMAIL: identity.email,
              GIT_AUTHOR_DATE: date,
              GIT_COMMITTER_DATE: date,
            },
          },
        )
      ).trim();
      requireCommitSha(sealed);
      const sealedTree = (
        await must("rev-parse", ["--verify", `${sealed}^{tree}`], call)
      ).trim();
      if (sealedTree !== headTree) {
        throw new Error(
          "the tree of the merge commit is not the tree of the head",
        );
      }
      return sealed;
    });
  }

  // 木の全体から、自動のマージが書いた衝突の印の行を持つファイルを探す。
  // 印の行は、名前が SHA で、名前の後ろは、なし、改行コード、`:<パス>`のどれか(名前の変更を伴う衝突)である。
  // パターンに入れる SHA は、16進だけに絞ってあるので、正規表現の記号を含まない。
  async function conflictMarkerPaths(
    fullName: string,
    commit: string,
    ours: string,
    theirs: string,
  ): Promise<readonly string[]> {
    requireCommitSha(commit, ours, theirs);
    return inView(fullName, async (view) => {
      // 見つかれば 0、見つからなければ 1 で終わる。ほかの終わりは、git の失敗である。
      // `-a` で、バイナリのファイルもテキストとして探す。`-z` で、パスを NUL で区切る。
      const outcome = await finished(
        "grep",
        [
          "-l",
          "-z",
          "-a",
          "-E",
          "-e",
          `^<<<<<<< ${ours}([:[:space:]].*)?$`,
          "-e",
          `^>>>>>>> ${theirs}([:[:space:]].*)?$`,
          commit,
          "--",
        ],
        { gitDir: view, env: ISOLATED_GIT_ENV },
      );
      if (outcome.exitCode === 1) return [];
      if (outcome.exitCode !== 0) {
        throw new Error(failureDetail("grep", outcome));
      }
      // 出力の項目は `<コミット>:<パス>`。
      return splitNul(outcome.stdout).map((entry) =>
        entry.slice(commit.length + 1),
      );
    });
  }

  // 木の全体から、名前を使っている行を探す。名前は、正規表現として読ませない(`-F`)。
  async function nameUses(
    fullName: string,
    commit: string,
    names: readonly string[],
  ): Promise<readonly NameUse[]> {
    requireCommitSha(commit);
    if (names.length === 0) return [];
    return inView(fullName, async (view) => {
      // `-w` で、名前の一部に当たる語を除く。`-I` で、バイナリのファイルを除く。`-o` で、行の中身を書かせず、当たった名前だけを書かせる。
      const outcome = await finished(
        "grep",
        [
          "-n",
          "-z",
          "-I",
          "-w",
          "-o",
          "-F",
          ...names.flatMap((name) => ["-e", name]),
          commit,
          "--",
        ],
        {
          gitDir: view,
          env: ISOLATED_GIT_ENV,
          maxStdoutBytes: NAME_USES_MAX_BYTES,
        },
      );
      if (outcome.exitCode === 1) return [];
      if (outcome.exitCode !== 0) {
        throw new Error(failureDetail("grep", outcome));
      }
      return parseNameUses(outcome.stdout, commit);
    });
  }

  // コミットの生のオブジェクトを、参照のない一時のリポジトリから、SHA だけで読む。
  async function readCommitObject(
    fullName: string,
    sha: string,
  ): Promise<string> {
    requireCommitSha(sha);
    return inView(fullName, (view) =>
      must("cat-file", ["commit", sha], {
        gitDir: view,
        env: ISOLATED_GIT_ENV,
      }),
    );
  }

  async function version() {
    return parseGitVersion(await must("version", [], {}));
  }

  async function treeDiff(
    fullName: string,
    from: string,
    to: string,
  ): Promise<readonly TreeDiffEntry[]> {
    requireCommitSha(from, to);
    return inView(fullName, async (view) => {
      const call = { gitDir: view, env: ISOLATED_GIT_ENV };
      const raw = await must("diff", rawDiffArgs(from, to), call);
      // textconv と外部の差分コマンドを効かせずに数える。NUL のあるバイナリのファイルは、git が数えず null になる。見るためのリポジトリは、リポジトリの属性(`.gitattributes`)を読まない。
      const numstat = await must(
        "diff",
        [
          "--numstat",
          "-z",
          "--no-renames",
          "--no-textconv",
          "--no-ext-diff",
          ...DIFF_GUARDS,
          from,
          to,
          "--",
        ],
        call,
      );
      return treeDiffEntries(parseRaw(raw), parseNumstat(numstat));
    });
  }

  async function textDiff(
    fullName: string,
    from: string,
    to: string,
  ): Promise<string> {
    requireCommitSha(from, to);
    return inView(fullName, (view) =>
      must("diff", [...UNIFIED_DIFF_ARGS, from, to, "--"], {
        gitDir: view,
        env: ISOLATED_GIT_ENV,
      }),
    );
  }

  async function fullContextDiff(
    fullName: string,
    from: string,
    to: string,
    paths: readonly string[],
    maxBytes: number,
  ): Promise<string | undefined> {
    requireCommitSha(from, to);
    // パスを渡さない git は、全部のファイルの差分を出す。
    if (paths.length === 0) return "";
    return inView(fullName, async (view) => {
      const result = await gitResult(
        "diff",
        [
          ...UNIFIED_DIFF_ARGS,
          `--unified=${WHOLE_FILE_CONTEXT}`,
          from,
          to,
          "--",
          // `*` や `[` を含む名前を、パターンとして読ませない。
          ...paths.map((path) => `:(literal)${path}`),
        ],
        { gitDir: view, env: ISOLATED_GIT_ENV, maxStdoutBytes: maxBytes },
      );
      if (result === "too_large") return undefined;
      const outcome = finishedOutcome(result);
      if (outcome?.exitCode !== 0) {
        throw new Error(failureDetail("diff", outcome));
      }
      return outcome.stdout;
    });
  }

  // 作業のフォルダの、git の記録と、複製の場所。
  // 前の版が作ったものには、作業ごとの複製がないので、git に聞く。続けられない実行の変更を、patch に残すときだけ通る。
  // 消してよい条件: 共有の複製に作業のフォルダを作る版(v0.324.1 まで)から、更新する人がいないとき。
  async function placesOf(
    path: string,
  ): Promise<{ readonly record: string; readonly clone: string }> {
    // なければ、git は、上のフォルダのリポジトリ(ホームのものなど)を使ってしまう。
    if (!existsSync(join(path, ".git"))) {
      throw new Error(`${path} is not a worktree`);
    }
    if (hasOwnClone(path)) {
      return { record: recordOf(path), clone: workClonePath(path) };
    }
    const ask = async (what: string) => {
      const args = ["--path-format=absolute", what];
      return (await must("rev-parse", args, { cwd: path })).trim();
    };
    return {
      record: await ask("--git-dir"),
      clone: await ask("--git-common-dir"),
    };
  }

  // 作業のフォルダを扱う git を、その場で作る一時のリポジトリで動かす。`run` は、渡された呼び出しで git を動かす。
  // 作業のコマンドは、作業ごとの複製の設定を書ける(VM の中と、囲わない実行)。
  // git は、設定にあるコマンド(フィルタ、差分の道具など)を動かすので、複製の設定を読ませると、VM の外でコマンドが動く。
  // 索引と HEAD は写しなので、書き換えても、作業のフォルダの記録は変わらない。
  // `readsHead` を偽にすると、HEAD を写さない。HEAD が壊れていても動く。
  async function onWorktree<T>(
    path: string,
    run: (call: WorktreeCall) => Promise<T>,
    readsHead = true,
  ): Promise<T> {
    const places = await placesOf(path);
    const work = mkdtempSync(join(privateTemp(), "afk-worktree-"));
    try {
      const view = join(work, "view.git");
      // `git init` で作る。大文字と小文字の区別などの、ファイルシステムに合わせた設定が要るため。
      const made = await initBare(await objectFormatOf(places.clone), view);
      if (!made.ok) throw new Error(made.detail);
      writeFileSync(
        join(view, "objects", "info", "alternates"),
        `${join(places.clone, "objects")}\n`,
      );
      await copyIndex(places, view);
      const head = readsHead ? await headOf(places, view) : undefined;
      if (head !== undefined) writeFileSync(join(view, "HEAD"), `${head}\n`);
      return await run({
        gitDir: view,
        cwd: path,
        env: { GIT_WORK_TREE: path },
        config: [
          // 作業のフォルダの中のリポジトリの設定も、読ませない。
          "submodule.recurse=false",
          // 索引を分けて書かせない。記録へ戻すのは、`index` の1つだけのため。
          "core.splitIndex=false",
        ],
      });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  // 作業のフォルダの HEAD のコミット。まだコミットのないブランチにいるか、コミットを読めなければ undefined。
  async function headOf(
    { record, clone }: { readonly record: string; readonly clone: string },
    view: string,
  ): Promise<string | undefined> {
    const head = await readHead(record);
    const sha = "sha" in head ? head.sha : await readRef(clone, head.ref);
    return sha === undefined ? undefined : commitIn(view, sha);
  }

  // `sha` が、`view` から読めるコミットなら、それを返す。
  async function commitIn(
    view: string,
    sha: string,
  ): Promise<string | undefined> {
    // `--quiet` では、オブジェクトがないときに、何も出さずに 1 で終わる。
    const outcome = await finished(
      "rev-parse",
      ["--verify", "--quiet", `${sha}^{commit}`],
      { gitDir: view, env: ISOLATED_GIT_ENV },
    );
    if (outcome.exitCode === 1) return undefined;
    if (outcome.exitCode !== 0) {
      throw new Error(failureDetail("rev-parse", outcome));
    }
    return outcome.stdout.trim();
  }

  // 作業のフォルダの変更を、すべて索引に足す。
  // `add --all` は、取り出したサブモジュールの中をのぞき、そこの設定のフィルタを動かす。
  // そのため、先に `update-index` で、中をのぞかずにコミットだけを取り込み、`add --all` には見せない印(skip-worktree)を付ける。
  async function addAll(path: string, call: GitCall): Promise<void> {
    const entries = await must("ls-files", ["--stage", "-z"], call);
    // 項目は `<mode> <blob> <段>\t<path>` の形。
    const submodules = splitNul(entries)
      .filter((entry) => entry.startsWith("160000 "))
      .map((entry) => entry.slice(entry.indexOf("\t") + 1))
      .filter(
        (submodule) =>
          existsSync(join(path, submodule, ".git")) &&
          !isBehindLink(path, submodule),
      );
    await must("update-index", ["--", ...submodules], call);
    await must("update-index", ["--skip-worktree", "--", ...submodules], call);
    await must("add", ["--all"], call);
  }

  async function writePatch(
    path: string,
    sha: string,
    file: string,
  ): Promise<void> {
    mkdirSync(dirname(file), { recursive: true });
    await onWorktree(path, async (call) => {
      // 新しいファイルも含めるため、索引の写しにすべてを足して、写しと比べる。
      await addAll(path, call);
      // 利用者の設定の `diff.noprefix` などに左右されず、`git apply` で当てられる形にする。
      await must(
        "diff",
        [
          "--cached",
          "--binary",
          "--no-color",
          "--no-ext-diff",
          // 属性の `diff=<名前>` が、利用者の設定の textconv を動かさないようにする。
          "--no-textconv",
          "--src-prefix=a/",
          "--dst-prefix=b/",
          `--output=${file}`,
          sha,
        ],
        call,
      );
    });
  }

  return {
    async sync(fullName, branch) {
      if (!isFullName(fullName)) {
        return { ok: false, detail: invalidRepositoryName(fullName) };
      }
      const repo = clonePath(fullName);
      if (!existsSync(repo)) {
        const cloned = await cloneInto(fullName, repo);
        if (!cloned.ok) return cloned;
      }
      // fetch は、alternates が指すリポジトリで、gh のログインを持ったまま、ファクトリーの設定を外した git を動かす。
      if (hasAlternates(repo)) return { ok: false, detail: ALTERNATES_DETAIL };
      return inScratch(async (scratch) => {
        const stopped = await stopCloneMaintenance(repo);
        if (!stopped.ok) return stopped;
        return mirrorThrough(scratch, fullName, repo, branch);
      });
    },

    async branchTaken(fullName, branch) {
      // 参照の指定は、名前の下の参照にも当たる。`a/b` があるとき、`a` は作れないので、使われているとみなす。
      const stdout = await must(
        "for-each-ref",
        [
          "--format=%(refname)",
          `${BRANCH_REF_PREFIX}${branch}`,
          `${TRACKING_PREFIX}${branch}`,
        ],
        { gitDir: clonePath(fullName) },
      );
      return stdout.trim() !== "";
    },

    async readFile(fullName, sha, path) {
      const outcome = await finished("cat-file", ["blob", `${sha}:${path}`], {
        gitDir: clonePath(fullName),
      });
      return outcome.exitCode === 0 ? outcome.stdout : undefined;
    },

    async listFiles(fullName, sha, dir) {
      // `<sha>:<dir>` の木を読むと、`dir` という名前のファイルを取り違えない。出力は `dir` からのパスになる。
      const outcome = await finished("ls-tree", ["-r", "-z", `${sha}:${dir}`], {
        gitDir: clonePath(fullName),
      });
      if (outcome.exitCode !== 0) {
        // 根の木は、コミットがあれば必ずある。読めなければ、空と取り違えないよう、いつも投げる。
        if (dir === "") throw new Error(failureDetail("ls-tree", outcome));
        // フォルダがないか、ファイルであることは、空として答える。コミットを読めないことは、空と取り違えないよう、投げる。
        const commit = await finished("cat-file", ["-e", `${sha}^{commit}`], {
          gitDir: clonePath(fullName),
        });
        if (commit.exitCode !== 0) {
          throw new Error(failureDetail("ls-tree", outcome));
        }
        return [];
      }
      // 項目は `<mode> <type> <object>\t<path>` の形。パスには空白が入りうるので、タブで分ける。
      return splitNul(outcome.stdout).map((record) => {
        const tab = record.indexOf("\t");
        const [mode, ...rest] = record.slice(0, tab).split(" ");
        return {
          path: posix.join(dir, record.slice(tab + 1)),
          kind: entryKind(mode),
          // 残りは `<type> <object>`。
          oid: rest.slice(1).join(""),
        };
      });
    },

    async exportDirectory(fullName, sha, dir, dest) {
      // `<sha>:<dir>` の木を書き出すと、`dir` のパスが付かず、中身がそのまま並ぶ。
      // 標準出力は文字列として読むのでバイナリを壊す。そのため、一時フォルダの tar のファイルに書かせ、そこから取り出す。
      const work = mkdtempSync(join(privateTemp(), "afk-export-"));
      try {
        const archive = join(work, "dir.tar");
        await must(
          "archive",
          ["--format=tar", `--output=${archive}`, `${sha}:${dir}`],
          { gitDir: clonePath(fullName) },
        );
        // 絶対パスや、外へ出るシンボリックリンクは、Bun が取り出すときに拒む。
        await new Bun.Archive(await Bun.file(archive).bytes()).extract(dest);
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    },

    async createWorktree(fullName, path, branch, sha, untrusted = false) {
      // 印は、worktree を作る前に置く。作るときの checkout が、すでに信頼しない木を扱うため。
      if (untrusted) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(untrustedMarker(path), "");
      }
      if (existsSync(path)) return false;
      const outcome = await addWorktree(fullName, path, branch, sha, untrusted);
      return outcome.exitCode === 0;
    },

    async listPaths(fullName, sha) {
      // `-z` なら、パスを引用符で囲まず、改行を含む名前も壊さない。
      // `--end-of-options` で、`-` で始まる値をオプションと読ませない。
      const stdout = await must(
        "ls-tree",
        ["-r", "-z", "--name-only", "--end-of-options", sha],
        { gitDir: clonePath(fullName) },
      );
      return splitNul(stdout);
    },

    async isAncestor(fullName, ancestor, descendant) {
      requireCommitSha(ancestor, descendant);
      return inView(fullName, async (view) => {
        // 祖先なら 0、祖先でなければ 1 で終わる。ほかの終わりは、git の失敗である。
        const outcome = await finished(
          "merge-base",
          ["--is-ancestor", ancestor, descendant],
          { gitDir: view, env: ISOLATED_GIT_ENV },
        );
        if (outcome.exitCode === 0) return true;
        if (outcome.exitCode === 1) return false;
        throw new Error(failureDetail("merge-base", outcome));
      });
    },

    async mergeBase(fullName, first, second) {
      requireCommitSha(first, second);
      return inView(fullName, async (view) => {
        // 共通の祖先がなければ 1 で終わる。ほかの終わりは、git の失敗である。
        const outcome = await finished("merge-base", ["--all", first, second], {
          gitDir: view,
          env: ISOLATED_GIT_ENV,
        });
        if (outcome.exitCode === 1) return undefined;
        if (outcome.exitCode !== 0) {
          throw new Error(failureDetail("merge-base", outcome));
        }
        // 共通の祖先が複数あれば、どれとも決められないので、ないものとして答える。
        const [only, ...others] = outcome.stdout
          .split("\n")
          .filter((line) => line !== "");
        return others.length === 0 ? only : undefined;
      });
    },

    async restoreWorktree(fullName, path, branch, sha) {
      // 引数をオプションと読ませないため、SHA とブランチの名前の形だけを受ける。
      if (!COMMIT_SHA.test(sha)) throw new Error(`invalid commit sha: ${sha}`);
      if (!isSafeBranchName(branch)) {
        throw new Error(`invalid branch name: ${branch}`);
      }
      if (!hasOwnClone(path)) {
        // 前の版が作ったものは、共有の複製を指しているので、使わずに作り直す。
        if (!existsSync(workClonePath(path))) {
          await rm(path, { recursive: true, force: true });
        }
        const added = await addWorktree(fullName, path, branch, sha, false);
        if (added.exitCode !== 0) {
          throw new Error(failureDetail("worktree", added));
        }
        return;
      }
      const workClone = workClonePath(path);
      await requireSelfContained(workClone);
      await copyShared(clonePath(fullName), workClone);
      const restore = async (call: WorktreeCall) => {
        // 利用者の設定のフィルタが使う。Git LFS は、足りないファイルを origin から取る。
        appendFileSync(
          join(call.gitDir, "config"),
          originSetting(cloneUrl(fullName)),
        );
        // `-f` は、コミットしていない変更を捨てる。`--end-of-options` で、後ろの値をオプションと読ませない。
        await must(
          "checkout",
          ["--quiet", "-f", "--detach", "--end-of-options", sha],
          call,
        );
        // 新しいファイルは、`checkout` では消えない。入れ子の git のリポジトリも、`-ff` で消す。git が無視するファイルは残す。
        await must("clean", ["--quiet", "-ffd"], call);
        const ref = `${BRANCH_REF_PREFIX}${branch}`;
        await writeSharedRefs(workClone, new Map([[ref, sha]]), [ref]);
        await settleRecord(path, branch, join(call.gitDir, "index"));
      };
      // 行き先を SHA で渡すので、今の HEAD は要らない。壊れた HEAD も、これで直る。
      await onWorktree(path, restore, false);
    },

    async hasWorktree(path) {
      return hasOwnClone(path);
    },

    async removeWorktree(fullName, path, branch) {
      for (const folder of [path, workClonePath(path)]) {
        await removeTree(folder);
      }
      const repo = clonePath(fullName);
      // 複製がなければ、前の版の worktree もブランチもない。最初の複製に失敗した実行の片付けを、失敗にしないため。
      if (!existsSync(repo)) return;
      // 前の版が共有の複製に作った、worktree の記録とブランチも消す。
      await underCloneLock(repo, async () => {
        await must("worktree", ["prune"], { gitDir: repo });
        // `prune` は、ロックされた記録を残す。ロックは、作る途中で git が止められると残る。`--force` を2つ渡すと消える。
        await unlessGone(
          "worktree",
          ["remove", "--force", "--force", "--", path],
          { gitDir: repo },
          "is not a working tree",
        );
        if (branch === null) return;
        await unlessGone(
          "branch",
          ["--delete", "--force", "--", branch],
          { gitDir: repo },
          `branch '${branch}' not found`,
        );
      });
    },

    async currentBranch(path) {
      const head = await readHead(recordOf(path));
      return "ref" in head && head.ref.startsWith(BRANCH_REF_PREFIX)
        ? head.ref.slice(BRANCH_REF_PREFIX.length)
        : null;
    },

    async firstParent(fullName, commit) {
      requireCommitSha(commit);
      return inView(fullName, async (view) => {
        const stdout = await must(
          "log",
          ["-1", "--no-show-signature", "--format=%P", commit, "--"],
          { gitDir: view, env: ISOLATED_GIT_ENV },
        );
        return stdout.trim().split(" ")[0] || null;
      });
    },

    async commitsBetween(fullName, base, head, options) {
      requireCommitSha(base, head);
      return inView(fullName, async (view) => {
        // 利用者の設定の `log.showSignature` が、出力に署名の確かめを混ぜないようにする。
        const stdout = await must(
          "log",
          [
            "-z",
            "--reverse",
            ...(options?.firstParent === true ? ["--first-parent"] : []),
            ...(options?.noMerges === true ? ["--no-merges"] : []),
            "--no-show-signature",
            "--format=%H%n%B",
            `${base}..${head}`,
            "--",
          ],
          { gitDir: view, env: ISOLATED_GIT_ENV },
        );
        return splitNul(stdout).map((record) => {
          const newline = record.indexOf("\n");
          return {
            sha: record.slice(0, newline),
            message: record.slice(newline + 1).trimEnd(),
          };
        });
      });
    },

    async fetchPullRequestHead(fullName, prNumber) {
      if (!isFullName(fullName)) {
        return { ok: false, detail: invalidRepositoryName(fullName) };
      }
      const repo = clonePath(fullName);
      // 取り込むのは、複製のオブジェクトの中だけである。なければ、複製し直さずに失敗にする。
      if (!existsSync(repo)) {
        return { ok: false, detail: `the clone of ${fullName} does not exist` };
      }
      // 理由は `sync` と同じ。alternates が指すリポジトリで、gh のログインを持ったまま git を動かさないため。
      if (hasAlternates(repo)) return { ok: false, detail: ALTERNATES_DETAIL };
      const ref = `refs/pull/${prNumber}/head`;
      return inScratch(async (scratch) => {
        const prepared = await prepareScratch(scratch, repo);
        if (!prepared.ok) return prepared;
        const fetched = await fetchThrough(
          scratch,
          repo,
          cloneUrl(fullName),
          `+${ref}:${ref}`,
          false,
          true,
        );
        if (!fetched.ok) return fetched;
        // 参照は一時のリポジトリにだけあるので、そこから読む。複製の参照は、書かず、読まない。
        const head = await attempt(
          "rev-parse",
          ["--verify", `${ref}^{commit}`],
          {
            gitDir: scratch,
            env: intoClone(repo),
          },
        );
        if (!head.ok) return head;
        return { ok: true, sha: head.stdout.trim() };
      });
    },

    async pullRequestCommits(fullName, prNumber, from) {
      if (!isFullName(fullName)) {
        return { ok: false, detail: invalidRepositoryName(fullName) };
      }
      // `from` は `git log` の範囲に埋め込むので、オプションや式を渡せない形に絞る。
      if (!COMMIT_SHA.test(from)) {
        return { ok: false, detail: `invalid commit sha: ${from}` };
      }
      const repo = clonePath(fullName);
      // 数えるのは、着手のコミットを持つ複製だけである。なければ、複製し直さずに失敗にする。
      if (!existsSync(repo)) {
        return { ok: false, detail: `the clone of ${fullName} does not exist` };
      }
      // 理由は `sync` と同じ。alternates が指すリポジトリで、gh のログインを持ったまま git を動かさないため。
      if (hasAlternates(repo)) return { ok: false, detail: ALTERNATES_DETAIL };
      // GitHub が消さない参照を読む。マージの直後にブランチを自動で消すリポジトリでも読めるようにするため。
      const ref = `refs/pull/${prNumber}/head`;
      return inScratch(async (scratch) => {
        const prepared = await prepareScratch(scratch, repo);
        if (!prepared.ok) return prepared;
        const fetched = await fetchThrough(
          scratch,
          repo,
          cloneUrl(fullName),
          `+${ref}:${ref}`,
          false,
        );
        if (!fetched.ok) return fetched;
        // 参照は一時のリポジトリにだけあり、オブジェクトは複製にあるので、一時のリポジトリで複製のオブジェクトを読む。
        // 利用者の設定の `log.showSignature` が、出力に署名の確かめを混ぜないようにする。
        const log = await attempt(
          "log",
          [
            "-z",
            "--reverse",
            "--first-parent",
            "--no-show-signature",
            "--format=%H %P%n%B",
            `${from}..${ref}`,
            "--",
          ],
          { gitDir: scratch, env: intoClone(repo) },
        );
        if (!log.ok) return log;
        return { ok: true, commits: parseBranchLog(log.stdout) };
      });
    },

    async branchHead(fullName, path, branch) {
      const ref = `${BRANCH_REF_PREFIX}${branch}`;
      const workClone = workClonePath(path);
      await requireSelfContained(workClone);
      const sha = await readRef(workClone, ref);
      return sha === undefined ? undefined : takeIn(fullName, path, sha);
    },

    async isClean(path) {
      // 利用者の設定の `status.showUntrackedFiles` に左右されず、新しいファイルも数える。
      return onWorktree(path, async (call) => {
        const stdout = await must(
          "status",
          ["--porcelain", "-z", "--untracked-files=normal", SHALLOW_SUBMODULES],
          call,
        );
        return stdout === "";
      });
    },

    async changesSince(fullName, from, to) {
      requireCommitSha(from, to);
      // 名前を変えたファイルの、元のパスも印の対象にするため、名前の変更を見つけさせない。
      // mode を読むため `--raw` にする。CI のファイル(シンボリックリンク)の決まりに使う。
      // 作業のフォルダの設定(`diff.relative` と `core.worktree` など)で、差分を絞らせないよう、参照のない一時のリポジトリで読む。
      return inView(fullName, async (view) => {
        const stdout = await must("diff", rawDiffArgs(from, to), {
          gitDir: view,
          env: ISOLATED_GIT_ENV,
        });
        return parseRaw(stdout).map(
          ({ status, path: file, oldMode, newMode }) => ({
            status,
            path: file,
            oldMode,
            newMode,
          }),
        );
      });
    },

    async changedPaths(path) {
      const stdout = await onWorktree(path, (call) =>
        must(
          "status",
          [
            "--porcelain",
            "-z",
            "--untracked-files=all",
            "--no-renames",
            SHALLOW_SUBMODULES,
          ],
          call,
        ),
      ).catch(() => undefined);
      if (stdout === undefined) return undefined;
      // 項目は `XY <path>` の形。
      return splitNul(stdout).map((record) => record.slice(3));
    },

    async isIgnored(path, relativePath, ignoringIndex = false) {
      // 無視するときは 0、しないときは 1 で終わる。ほかの終わりは、git の失敗である。
      const outcome = await onWorktree(path, (call) =>
        finished(
          "check-ignore",
          [
            "--quiet",
            ...(ignoringIndex ? ["--no-index"] : []),
            "--",
            relativePath,
          ],
          call,
        ),
      );
      if (outcome.exitCode === 0) return true;
      if (outcome.exitCode === 1) return false;
      throw new Error(failureDetail("check-ignore", outcome));
    },

    writePatch,

    treeDiff,
    textDiff,
    fullContextDiff,

    async writeTextDiff(fullName, from, to, file) {
      const text = await textDiff(fullName, from, to);
      await Bun.write(file, showHiddenCharacters(text).text);
      return text;
    },

    mergeForResolution,

    sealMerge,
    readIdentity,
    readCommitObject,

    conflictMarkerPaths,
    nameUses,

    async supportsMergeResolution() {
      return isAtLeast(await version(), MERGE_TREE_WRITE_TREE_VERSION);
    },

    async listSymlinks(fullName, sha) {
      requireCommitSha(sha);
      return inView(fullName, async (view) => {
        const stdout = await must("ls-tree", ["-r", "-z", "--full-tree", sha], {
          gitDir: view,
          env: ISOLATED_GIT_ENV,
        });
        return parseSymlinkRecords(stdout);
      });
    },

    async readBlob(fullName, oid, maxBytes, options): Promise<BlobRead> {
      return readBlobAt(clonePath(fullName), oid, maxBytes, options?.keepBom);
    },

    async readTreeFile(fullName, sha, path, maxBytes): Promise<TreeFileRead> {
      requireCommitSha(sha);
      const stdout = await inView(fullName, (view) =>
        must("ls-tree", ["-z", "--full-tree", sha, "--", path], {
          gitDir: view,
          env: ISOLATED_GIT_ENV,
        }),
      );
      const entry = parseTreeFileEntry(stdout, path);
      if (entry === undefined) return { kind: "absent" };
      if (!entry.regular) return { kind: "not_regular" };
      return readBlobAt(clonePath(fullName), entry.oid, maxBytes);
    },

    async blobSizes(fullName, oids) {
      if (oids.length === 0) return new Map();
      // 大きさだけを読み、中身は読まない。ID は16進だけなので、改行で区切った入力と出力で足りる。
      const stdout = await must(
        "cat-file",
        ["--batch-check=%(objectname) %(objecttype) %(objectsize)"],
        { gitDir: clonePath(fullName), stdin: batchCheckInput(oids) },
      );
      return parseBlobSizes(stdout);
    },
  };
}
