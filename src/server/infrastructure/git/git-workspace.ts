import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, posix, sep } from "node:path";

import type {
  BlobRead,
  GitWorkspace,
  TreeDiffEntry,
  TreeEntry,
} from "@/server/application/ports/git-workspace";
import { isFullName } from "@/server/domain/repository-name";
import {
  cloneDir,
  invalidRepositoryName,
} from "@/server/infrastructure/git/clone-path";
import {
  batchCheckInput,
  parseBlobSizes,
  parseNumstat,
  parseRaw,
  parseSymlinkRecords,
  splitNul,
  treeDiffEntries,
} from "@/server/infrastructure/git/diff-output";
import { parseBranchLog } from "@/server/infrastructure/git/log-output";
import {
  FACTORY_GIT_CONFIG,
  gitEnv,
  REMOTE_AUTH,
} from "@/server/infrastructure/git/remote-auth";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  type CommandOutcome,
  runCommand,
} from "@/server/infrastructure/process/spawn-command";

// bare で複製すると、origin のブランチが refs/heads に写るだけで、`refs/remotes/origin/` には何もできない。
// 通常の複製と同じ場所に、origin のブランチを写す対応。fetch のたびに明示して渡す。
const FETCH_REFSPEC = "+refs/heads/*:refs/remotes/origin/*";

// origin のブランチを写す先。複製の中で、origin の今の状態を表す。
const TRACKING_PREFIX = "refs/remotes/origin/";

// `git ls-remote --symref <url> HEAD` の出力。1行目が既定のブランチ、2行目がその SHA。
// origin が空か、HEAD がブランチを指していなければ、1行目が出ない。
const REMOTE_HEAD = /^ref: refs\/heads\/(.+)\tHEAD\n([0-9a-f]+)\tHEAD$/m;

const BRANCH_REF_PREFIX = "refs/heads/";

const CONFIG_DIR = ".afk-factory";
const CONFIG_FILE = "config.json";
const CONFIG_PATH = `${CONFIG_DIR}/${CONFIG_FILE}`;

// ルートに足す指示のファイル。
const CLAUDE_MD_FILE = "CLAUDE.md";

// `ls-tree` の、木の項目。シンボリックリンク(120000)やサブモジュール(160000)は当たらない。
const TREE_RECORD = /^040000 tree [0-9a-f]+\t/;
const TREE_PREFIX_LENGTH = "040000 tree ".length;

// `ls-tree -z` の1項目(`<mode> <type> <object>\t<name>`)の、タブの後の名前を返す。
// 項目は `mktree -z` の入力と同じ形なので、そのまま渡せる。
function treeRecordName(record: string): string {
  return record.slice(record.indexOf("\t") + 1);
}

// `relativePath` が worktree の外を指さず、途中にシンボリックリンクがないかを返す。
function isInsideWithoutLinks(root: string, relativePath: string): boolean {
  const parts = relativePath.split(sep);
  if (isAbsolute(relativePath) || parts.includes("..") || relativePath === "") {
    return false;
  }
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    try {
      if (lstatSync(current).isSymbolicLink()) return false;
    } catch {
      // まだない部分は、これから作る。
    }
  }
  return true;
}

// 設定で差分を隠させたり、並べ替えさせたりしないための引数。
// `--ignore-submodules=none` は、`.gitmodules` の `ignore` と `diff.ignoreSubmodules` を効かせず、サブモジュールの変更を必ず出す。
// `-O/dev/null` は、`diff.orderFile` を効かせず、パスの名前の順に並べる。
const DIFF_GUARDS = ["--ignore-submodules=none", "-O/dev/null"];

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
  // worktree で動かすときの、その場所。
  readonly cwd?: string;
  readonly remote?: boolean;
  // 標準入力に渡す文字列。
  readonly stdin?: string;
  readonly env?: Readonly<Record<string, string>>;
};

type SyncResult = Awaited<ReturnType<GitWorkspace["sync"]>>;

type Failure = { readonly ok: false; readonly detail: string };

type Attempt = { readonly ok: true; readonly stdout: string } | Failure;

// コミットの SHA。SHA-1 か SHA-256 の小文字の16進だけを受ける。
const COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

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
 * 複製に `objects/info/alternates` があれば、sync を失敗にする。
 * ファクトリーが書き換える git の設定は、ない。
 * `owner/name` の形でない `fullName` は、`sync` では失敗として返し、ほかでは例外を投げる。
 *
 * @param options `reposDir` は複製を置くフォルダ。複製は `<reposDir>/<owner>/<name>.git` に置く。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを git に写す。
 *   `timeoutMs` は、git のコマンドを1つ諦めるまでのミリ秒。
 *   `cloneUrl` は `owner/name` から複製の元の URL を作る。省くと GitHub の HTTPS の URL。テストは一時フォルダを指す。
 *   `registry` があれば、動いている git を登録し、`stopAll` で止められるようにする。
 * @returns git の portsの ports。
 */
export function createGitWorkspace(options: {
  readonly reposDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly cloneUrl?: (fullName: string) => string;
  readonly registry?: ProcessRegistry;
}): GitWorkspace {
  const cloneUrl =
    options.cloneUrl ??
    ((fullName: string) => `https://github.com/${fullName}.git`);
  const clonePath = (fullName: string) => cloneDir(options.reposDir, fullName);

  // bare の複製は `--git-dir` で指す。作業のフォルダの git の文脈に左右されないよう、cwd は一時フォルダにする。
  // LC_ALL=C は、見分けに使う標準エラーの文言を、訳させないため。
  function git(
    subcommand: string,
    args: readonly string[],
    call: GitCall,
  ): Promise<CommandOutcome | undefined> {
    return runCommand(
      [
        "git",
        ...(call.gitDir === undefined ? [] : [`--git-dir=${call.gitDir}`]),
        ...FACTORY_GIT_CONFIG,
        ...(call.remote === true ? REMOTE_AUTH : []),
        subcommand,
        ...args,
      ],
      {
        cwd: call.cwd ?? tmpdir(),
        env: gitEnv(options.env, call.remote === true, {
          // 複製の replace ref で、読む内容を差し替えさせない。push するのは本物の内容のため。
          GIT_NO_REPLACE_OBJECTS: "1",
          ...call.env,
        }),
        timeoutMs: options.timeoutMs,
        registry: options.registry,
        ...(call.stdin === undefined ? {} : { stdin: call.stdin }),
      },
    );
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

  // 途中で止まった複製を、できあがった複製と取り違えないよう、隣の一時フォルダに複製してから名前を変える。
  async function cloneInto(fullName: string, repo: string): Promise<Attempt> {
    const partial = `${repo}.partial`;
    rmSync(partial, { recursive: true, force: true });
    const cloned = await attempt(
      "clone",
      ["--bare", "--quiet", "--", cloneUrl(fullName), partial],
      { remote: true },
    );
    if (!cloned.ok) return cloned;
    try {
      renameSync(partial, repo);
    } catch (error) {
      rmSync(partial, { recursive: true, force: true });
      return {
        ok: false,
        detail: `could not move the clone into place: ${String(error)}`,
      };
    }
    return cloned;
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
      scratch = mkdtempSync(join(tmpdir(), "afk-sync-"));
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

  // 一時のリポジトリを、複製と同じオブジェクトの形式で作り、複製の参照を写す。写した参照を返す。
  async function prepareScratch(
    scratch: string,
    repo: string,
  ): Promise<
    { readonly ok: true; readonly before: Map<string, string> } | Failure
  > {
    // 一時のリポジトリは、複製と同じオブジェクトの形式(SHA-1 か SHA-256)で作る。
    // 利用者の設定の `init.defaultObjectFormat` に従うと、複製のオブジェクトと参照を扱えないことがあるため。
    const objectFormat = await attempt("rev-parse", ["--show-object-format"], {
      gitDir: repo,
    });
    if (!objectFormat.ok) return objectFormat;
    // `--template=` で、利用者の設定のテンプレートを写さない。テンプレートはフックを含みうるため。
    const init = await attempt(
      "init",
      [
        "--quiet",
        "--bare",
        "--template=",
        `--object-format=${objectFormat.stdout.trim()}`,
        scratch,
      ],
      {},
    );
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
    return { ok: true, before };
  }

  // 一時のリポジトリから、明示した URL で、`refspec` の参照を取り込む。オブジェクトは複製に直接入れる。
  // タグは写さない。自動の保守は、設定で止めたうえで、引数でも止める(理由は `FACTORY_GIT_CONFIG`)。
  function fetchThrough(
    scratch: string,
    repo: string,
    url: string,
    refspec: string,
    prune: boolean,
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
      { gitDir: scratch, remote: true, env: intoClone(repo) },
    );
  }

  // 一時のリポジトリで origin と話し、既定のブランチの SHA と、origin のブランチを複製に写す。
  async function mirrorThrough(
    scratch: string,
    fullName: string,
    repo: string,
  ): Promise<SyncResult> {
    const url = cloneUrl(fullName);
    const prepared = await prepareScratch(scratch, repo);
    if (!prepared.ok) return prepared;
    const { before } = prepared;
    // fetch の前に、既定のブランチとその SHA を読む。
    // 間に origin が進んでも、fetch はその SHA を含む新しい状態を取り込むので、SHA のコミットは複製に入る。
    // 先に fetch すると、その後に進んだ origin の SHA を返し、複製にないコミットを指してしまう。
    const head = await attempt("ls-remote", ["--symref", url, "HEAD"], {
      gitDir: scratch,
      remote: true,
    });
    if (!head.ok) return head;
    const match = REMOTE_HEAD.exec(head.stdout);
    if (match?.[1] === undefined || match[2] === undefined) {
      return { ok: false, detail: "origin has no default branch" };
    }
    // 写す参照は `refs/remotes/origin/` だけにする。
    const fetched = await fetchThrough(scratch, repo, url, FETCH_REFSPEC, true);
    if (!fetched.ok) return fetched;
    const now = await attempt(
      "for-each-ref",
      ["--format=%(objectname) %(refname)", TRACKING_PREFIX],
      { gitDir: scratch },
    );
    if (!now.ok) return now;
    const tracked = new Map(
      [...before].filter(([ref]) => ref.startsWith(TRACKING_PREFIX)),
    );
    const changes = refChanges(tracked, parseRefs(now.stdout));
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
    return { ok: true, defaultBranch: match[1], sha: match[2] };
  }

  async function treeDiff(
    fullName: string,
    from: string,
    to: string,
  ): Promise<readonly TreeDiffEntry[]> {
    const gitDir = clonePath(fullName);
    const raw = await must("diff", rawDiffArgs(from, to), { gitDir });
    // textconv と外部の差分コマンドを効かせずに数える。属性や NUL でバイナリのファイルは、git が数えず null になる。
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
      { gitDir },
    );
    return treeDiffEntries(parseRaw(raw), parseNumstat(numstat));
  }

  return {
    async sync(fullName) {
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
      return inScratch((scratch) => mirrorThrough(scratch, fullName, repo));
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
      if (outcome.exitCode !== 0) return [];
      // 項目は `<mode> <type> <object>\t<path>` の形。パスには空白が入りうるので、タブで分ける。
      return splitNul(outcome.stdout).map((record) => {
        const tab = record.indexOf("\t");
        return {
          path: posix.join(dir, record.slice(tab + 1)),
          kind: entryKind(record.slice(0, tab).split(" ")[0]),
        };
      });
    },

    async exportDirectory(fullName, sha, dir, dest) {
      // `<sha>:<dir>` の木を書き出すと、`dir` のパスが付かず、中身がそのまま並ぶ。
      // 標準出力は文字列として読むのでバイナリを壊す。そのため、一時フォルダの tar のファイルに書かせ、そこから取り出す。
      const work = mkdtempSync(join(tmpdir(), "afk-export-"));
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

    async createWorktree(fullName, path, branch, sha) {
      const outcome = await finished(
        "worktree",
        ["add", "--quiet", "-b", branch, "--", path, sha],
        { gitDir: clonePath(fullName) },
      );
      return outcome.exitCode === 0;
    },

    async createDetachedWorktree(fullName, path, sha) {
      const outcome = await finished(
        "worktree",
        ["add", "--quiet", "--detach", "--", path, sha],
        { gitDir: clonePath(fullName) },
      );
      return outcome.exitCode === 0;
    },

    async headCommit(path) {
      const stdout = await must("rev-parse", ["HEAD"], { cwd: path });
      return stdout.trim();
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

    async hasWorktree(path) {
      // worktree のフォルダには、複製を指す `.git` のファイルがある。フォルダごと消されていれば、ない。
      return existsSync(join(path, ".git"));
    },

    async removeWorktree(fullName, path, branch) {
      const repo = clonePath(fullName);
      // 複製がなければ、worktree もブランチもない。最初の複製に失敗した実行の片付けを、失敗にしないため。
      if (!existsSync(repo)) return;
      // フォルダだけが先に消えた worktree の、git の記録を先に片付ける。
      await must("worktree", ["prune"], { gitDir: repo });
      // 既にないときだけは、消えていればよいので許す。ロックされた worktree などは、呼ぶ側に知らせる。
      await unlessGone(
        "worktree",
        ["remove", "--force", "--", path],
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
    },

    async currentBranch(path) {
      // `--quiet` では、HEAD がブランチを指していないときに、何も出さずに 1 で終わる。
      const outcome = await finished("symbolic-ref", ["--quiet", "HEAD"], {
        cwd: path,
      });
      if (outcome.exitCode === 1) return null;
      if (outcome.exitCode !== 0) {
        throw new Error(failureDetail("symbolic-ref", outcome));
      }
      // HEAD は、タグなど、ブランチでない参照も指せる。
      const ref = outcome.stdout.trim();
      return ref.startsWith(BRANCH_REF_PREFIX)
        ? ref.slice(BRANCH_REF_PREFIX.length)
        : null;
    },

    async commitsSince(path, sha) {
      // 利用者の設定の `log.showSignature` が、出力に署名の確かめを混ぜないようにする。
      const stdout = await must(
        "log",
        [
          "-z",
          "--reverse",
          "--no-show-signature",
          "--format=%H%n%B",
          `${sha}..HEAD`,
        ],
        { cwd: path },
      );
      return splitNul(stdout).map((record) => {
        const newline = record.indexOf("\n");
        return {
          sha: record.slice(0, newline),
          message: record.slice(newline + 1).trimEnd(),
        };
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

    async branchHead(path, branch) {
      // `--quiet` では、参照がないときに、何も出さずに 1 で終わる。
      const outcome = await finished(
        "rev-parse",
        ["--verify", "--quiet", `${BRANCH_REF_PREFIX}${branch}^{commit}`],
        { cwd: path },
      );
      if (outcome.exitCode === 1) return undefined;
      if (outcome.exitCode !== 0) {
        throw new Error(failureDetail("rev-parse", outcome));
      }
      return outcome.stdout.trim();
    },

    async isClean(path) {
      // 利用者の設定の `status.showUntrackedFiles` に左右されず、新しいファイルも数える。
      const stdout = await must(
        "status",
        ["--porcelain", "-z", "--untracked-files=normal"],
        { cwd: path },
      );
      return stdout === "";
    },

    async changesSince(path, from, to) {
      // 名前を変えたファイルの、元のパスも印の対象にするため、名前の変更を見つけさせない。
      // mode を読むため `--raw` にする。CI のファイル(シンボリックリンク)の決まりに使う。
      const stdout = await must("diff", rawDiffArgs(from, to), { cwd: path });
      return parseRaw(stdout).map(
        ({ status, path: file, oldMode, newMode }) => ({
          status,
          path: file,
          oldMode,
          newMode,
        }),
      );
    },

    async changedPaths(path) {
      const result = await attempt(
        "status",
        ["--porcelain", "-z", "--untracked-files=all", "--no-renames"],
        { cwd: path },
      );
      if (!result.ok) return undefined;
      // 項目は `XY <path>` の形。
      return splitNul(result.stdout).map((record) => record.slice(3));
    },

    async writeWorktreeFile(path, relativePath, content) {
      if (!isInsideWithoutLinks(path, relativePath)) return false;
      const target = join(path, relativePath);
      try {
        mkdirSync(posix.dirname(target), { recursive: true });
        writeFileSync(target, content);
        return true;
      } catch {
        return false;
      }
    },

    async readWorktreeFile(path, relativePath) {
      if (!isInsideWithoutLinks(path, relativePath)) return undefined;
      try {
        return readFileSync(join(path, relativePath), "utf8");
      } catch {
        return undefined;
      }
    },

    async removeWorktreeFile(path, relativePath) {
      // 終わりがシンボリックリンクなら、リンクだけを消す。`rmSync` はリンクを辿らない。
      if (
        isAbsolute(relativePath) ||
        relativePath === "" ||
        relativePath.split(sep).includes("..") ||
        !isInsideWithoutLinks(path, posix.dirname(relativePath))
      ) {
        return false;
      }
      try {
        rmSync(join(path, relativePath), { force: true });
        return true;
      } catch {
        return false;
      }
    },

    async isIgnored(path, relativePath) {
      // 無視するときは 0、しないときは 1 で終わる。ほかの終わりは、git の失敗である。
      const outcome = await finished(
        "check-ignore",
        ["--quiet", "--", relativePath],
        { cwd: path },
      );
      if (outcome.exitCode === 0) return true;
      if (outcome.exitCode === 1) return false;
      throw new Error(failureDetail("check-ignore", outcome));
    },

    async commitConfig(fullName, baseSha, content, message, claudeMd) {
      const gitDir = clonePath(fullName);
      try {
        const blob = (
          await must("hash-object", ["-w", "--stdin"], {
            gitDir,
            stdin: content,
          })
        ).trim();
        const claudeBlob =
          claudeMd === undefined
            ? undefined
            : (
                await must("hash-object", ["-w", "--stdin"], {
                  gitDir,
                  stdin: claudeMd,
                })
              ).trim();
        const root = splitNul(
          await must("ls-tree", ["-z", "--end-of-options", baseSha], {
            gitDir,
          }),
        );
        // 大文字と小文字を区別しないファイルシステムで、`CLAUDE.md` とぶつかる名前も断る。
        if (
          claudeBlob !== undefined &&
          root.some(
            (record) =>
              treeRecordName(record).toLowerCase() ===
              CLAUDE_MD_FILE.toLowerCase(),
          )
        ) {
          return { ok: false, reason: "unexpected_tree" };
        }
        const existing = root.find(
          (record) => treeRecordName(record) === CONFIG_DIR,
        );
        let configDir: string[] = [];
        if (existing !== undefined) {
          if (!TREE_RECORD.test(existing)) {
            return { ok: false, reason: "not_a_tree" };
          }
          const oid = existing.slice(
            TREE_PREFIX_LENGTH,
            existing.indexOf("\t"),
          );
          configDir = splitNul(
            await must("ls-tree", ["-z", "--end-of-options", oid], { gitDir }),
          );
        }
        if (
          configDir.some((record) => treeRecordName(record) === CONFIG_FILE)
        ) {
          return { ok: false, reason: "unexpected_tree" };
        }
        const tree = async (records: readonly string[]) =>
          (
            await must("mktree", ["-z", "--missing"], {
              gitDir,
              stdin: records.map((record) => `${record}\0`).join(""),
            })
          ).trim();
        const newDir = await tree([
          ...configDir,
          `100644 blob ${blob}\t${CONFIG_FILE}`,
        ]);
        const newRoot = await tree([
          ...root.filter((record) => record !== existing),
          `040000 tree ${newDir}\t${CONFIG_DIR}`,
          ...(claudeBlob === undefined
            ? []
            : [`100644 blob ${claudeBlob}\t${CLAUDE_MD_FILE}`]),
        ]);
        const sha = (
          await must("commit-tree", [newRoot, "-p", baseSha, "-m", message], {
            gitDir,
          })
        ).trim();
        // 差分は、挙げたファイルだけで、どれも書いた blob の `100644` の追加でなければならない。
        const expected = [
          { path: CONFIG_PATH, oid: blob },
          ...(claudeBlob === undefined
            ? []
            : [{ path: CLAUDE_MD_FILE, oid: claudeBlob }]),
        ];
        const changes = await treeDiff(fullName, baseSha, sha);
        const exact =
          changes.length === expected.length &&
          expected.every(({ path, oid }) =>
            changes.some(
              (change) =>
                change.status === "A" &&
                change.path === path &&
                change.newMode === "100644" &&
                change.newOid === oid,
            ),
          );
        return exact
          ? { ok: true, sha }
          : { ok: false, reason: "unexpected_tree" };
      } catch {
        return { ok: false, reason: "git_failed" };
      }
    },

    async fastForward(path, sha) {
      // 16進のコミットだけを受ける。オプションの形の値で、git の引数を偽らせないため。
      if (!COMMIT_SHA.test(sha)) return false;
      const outcome = await finished("merge", ["--ff-only", "--quiet", sha], {
        cwd: path,
      });
      return outcome.exitCode === 0;
    },

    async writePatch(path, sha, file) {
      // 新しいファイルも含めるため、worktree の索引の写しにすべてを足して、写しと比べる。
      // worktree の索引そのものは変えない。
      const index = `${file}.index`;
      const source = await must(
        "rev-parse",
        ["--path-format=absolute", "--git-path", "index"],
        { cwd: path },
      );
      copyFileSync(source.trim(), index);
      try {
        const env = { GIT_INDEX_FILE: index };
        await must("add", ["--all"], { cwd: path, env });
        // 利用者の設定の `diff.noprefix` などに左右されず、`git apply` で当てられる形にする。
        await must(
          "diff",
          [
            "--cached",
            "--binary",
            "--no-color",
            "--no-ext-diff",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            `--output=${file}`,
            sha,
          ],
          { cwd: path, env },
        );
      } finally {
        rmSync(index, { force: true });
      }
    },

    treeDiff,

    async listSymlinks(fullName, sha) {
      const stdout = await must("ls-tree", ["-r", "-z", "--full-tree", sha], {
        gitDir: clonePath(fullName),
      });
      return parseSymlinkRecords(stdout);
    },

    async readBlob(fullName, oid, maxBytes): Promise<BlobRead> {
      const gitDir = clonePath(fullName);
      const size = Number(
        (await must("cat-file", ["-s", oid], { gitDir })).trim(),
      );
      if (size > maxBytes) return { kind: "too_large" };
      const text = await must("cat-file", ["blob", oid], { gitDir });
      return text.includes("\0") ? { kind: "binary" } : { kind: "text", text };
    },

    async blobSizes(fullName, oids) {
      if (oids.length === 0) return new Map();
      // 大きさだけを読み、中身は読まない。ID は 16 進だけなので、改行で区切った入力と出力で足りる。
      const stdout = await must(
        "cat-file",
        ["--batch-check=%(objectname) %(objecttype) %(objectsize)"],
        { gitDir: clonePath(fullName), stdin: batchCheckInput(oids) },
      );
      return parseBlobSizes(stdout);
    },
  };
}
