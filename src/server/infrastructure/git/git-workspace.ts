import { copyFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";

import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  type CommandOutcome,
  runCommand,
} from "@/server/infrastructure/process/spawn-command";

// origin と話すコマンドにだけ付ける、git の設定。
// 1つ目の空の値で、利用者の設定の credential.helper(キーチェーンなど)をすべて外す。
// 2つ目で、gh のログインを、そのコマンドの間だけ git に貸す。どの設定ファイルにも書かない。
const REMOTE_AUTH = [
  "-c",
  "credential.helper=",
  "-c",
  "credential.helper=!gh auth git-credential",
];

// bare で複製すると、origin のブランチが refs/heads に写るだけで、fetch の対応が設定されない。
// そのままでは `origin/<既定のブランチ>` ができないので、通常の複製と同じ対応を設定する。
const FETCH_REFSPEC = "+refs/heads/*:refs/remotes/origin/*";

// `git ls-remote --symref origin HEAD` の出力。1行目が既定のブランチ、2行目がその SHA。
// origin が空か、HEAD がブランチを指していなければ、1行目が出ない。
const REMOTE_HEAD = /^ref: refs\/heads\/(.+)\tHEAD\n([0-9a-f]+)\tHEAD$/m;

type GitCall = {
  // bare の複製で動かすときの、その場所。
  readonly gitDir?: string;
  // worktree で動かすときの、その場所。
  readonly cwd?: string;
  readonly remote?: boolean;
  readonly env?: Readonly<Record<string, string>>;
};

type Attempt =
  | { readonly ok: true; readonly stdout: string }
  | { readonly ok: false; readonly detail: string };

function failureDetail(
  subcommand: string,
  outcome: CommandOutcome | undefined,
): string {
  return outcome === undefined
    ? `git ${subcommand} could not run or did not finish`
    : `git ${subcommand} failed: ${outcome.stderr.trim()}`;
}

// NUL で区切られた出力を、空の要素を除いて分ける。
function splitNul(stdout: string): string[] {
  return stdout.split("\0").filter((part) => part !== "");
}

/**
 * ファクトリー専用の複製と worktree を、git で扱う `GitWorkspace` を作る。
 *
 * git の環境は `childEnv` で組み立て、`GIT_TERMINAL_PROMPT=0` で入力を待たせない。
 * `GH_CONFIG_DIR` は渡さない。fetch には、利用者の gh のログインが要るため。
 * 書き換える git の設定は、ファクトリーの複製の `remote.origin.fetch` だけにする。
 *
 * @param options `reposDir` は複製を置くフォルダ。複製は `<reposDir>/<owner>/<name>.git` に置く。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを git に写す。
 *   `timeoutMs` は、git のコマンドを1つ諦めるまでのミリ秒。
 *   `cloneUrl` は `owner/name` から複製の元の URL を作る。省くと GitHub の HTTPS の URL。テストは一時フォルダを指す。
 *   `registry` があれば、動いている git を登録し、`stopAll` で止められるようにする。
 * @returns git の作業場所の ports。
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
  const clonePath = (fullName: string) =>
    join(options.reposDir, `${fullName}.git`);

  // bare の複製は `--git-dir` で指す。作業フォルダの git の文脈に左右されないよう、cwd は一時フォルダにする。
  function git(
    subcommand: string,
    args: readonly string[],
    call: GitCall,
  ): Promise<CommandOutcome | undefined> {
    return runCommand(
      [
        "git",
        ...(call.gitDir === undefined ? [] : [`--git-dir=${call.gitDir}`]),
        ...(call.remote === true ? REMOTE_AUTH : []),
        subcommand,
        ...args,
      ],
      {
        cwd: call.cwd ?? tmpdir(),
        env: childEnv(options.env, { GIT_TERMINAL_PROMPT: "0", ...call.env }),
        timeoutMs: options.timeoutMs,
        registry: options.registry,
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

  return {
    async sync(fullName) {
      const repo = clonePath(fullName);
      if (!existsSync(repo)) {
        const cloned = await attempt(
          "clone",
          ["--bare", "--quiet", "--", cloneUrl(fullName), repo],
          { remote: true },
        );
        if (!cloned.ok) return cloned;
        const configured = await attempt(
          "config",
          ["remote.origin.fetch", FETCH_REFSPEC],
          { gitDir: repo },
        );
        if (!configured.ok) return configured;
      }
      // fetch の前に、既定のブランチとその SHA を読む。
      // 間に origin が進んでも、fetch はその SHA を含む新しい状態を取り込むので、SHA のコミットは複製に入る。
      // 先に fetch すると、その後に進んだ origin の SHA を返し、複製にないコミットを指してしまう。
      const head = await attempt("ls-remote", ["--symref", "origin", "HEAD"], {
        gitDir: repo,
        remote: true,
      });
      if (!head.ok) return head;
      const match = REMOTE_HEAD.exec(head.stdout);
      if (match?.[1] === undefined || match[2] === undefined) {
        return { ok: false, detail: "origin has no default branch" };
      }
      const fetched = await attempt("fetch", ["--prune", "--quiet", "origin"], {
        gitDir: repo,
        remote: true,
      });
      if (!fetched.ok) return fetched;
      return { ok: true, defaultBranch: match[1], sha: match[2] };
    },

    async readFile(fullName, sha, path) {
      const outcome = await finished("cat-file", ["blob", `${sha}:${path}`], {
        gitDir: clonePath(fullName),
      });
      return outcome.exitCode === 0 ? outcome.stdout : undefined;
    },

    async listFiles(fullName, sha, dir) {
      // `<sha>:<dir>` の木を読むと、`dir` という名前のファイルを取り違えない。出力は `dir` からのパスになる。
      const outcome = await finished(
        "ls-tree",
        ["-r", "-z", "--name-only", `${sha}:${dir}`],
        { gitDir: clonePath(fullName) },
      );
      if (outcome.exitCode !== 0) return [];
      return splitNul(outcome.stdout).map((path) => posix.join(dir, path));
    },

    async createWorktree(fullName, path, branch, sha) {
      const outcome = await git(
        "worktree",
        ["add", "--quiet", "-b", branch, "--", path, sha],
        { gitDir: clonePath(fullName) },
      );
      return outcome?.exitCode === 0;
    },

    async removeWorktree(fullName, path, branch) {
      const repo = clonePath(fullName);
      // worktree かブランチが既にないときは 0 以外で終わるが、消えていればよいので、終わり方は見ない。
      await finished("worktree", ["remove", "--force", "--", path], {
        gitDir: repo,
      });
      // フォルダだけが先に消えていると、remove は失敗し、git の記録が残る。それを片付けてからブランチを消す。
      await must("worktree", ["prune"], { gitDir: repo });
      await finished("branch", ["--delete", "--force", "--", branch], {
        gitDir: repo,
      });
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

    async isClean(path) {
      // 利用者の設定の `status.showUntrackedFiles` に左右されず、新しいファイルも数える。
      const stdout = await must(
        "status",
        ["--porcelain", "-z", "--untracked-files=normal"],
        { cwd: path },
      );
      return stdout === "";
    },

    async changedPaths(path, sha) {
      // 名前を変えたファイルの、元のパスも返すため、名前の変更を見つけさせない。
      const stdout = await must(
        "diff",
        ["--name-only", "-z", "--no-renames", sha, "HEAD", "--"],
        { cwd: path },
      );
      return splitNul(stdout);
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
  };
}
