import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import type {
  PullRequestHost,
  PullRequestMergeable,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import { isFullName } from "@/server/domain/repository-name";
import { GH_PINNED_ENV, ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import { cloneDir } from "@/server/infrastructure/git/clone-path";
import {
  ALTERNATES_DETAIL,
  hasAlternates,
} from "@/server/infrastructure/git/git-workspace";
import {
  FACTORY_GIT_CONFIG,
  gitEnv,
  REMOTE_AUTH,
} from "@/server/infrastructure/git/remote-auth";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  type CommandOutcome,
  runCommand,
} from "@/server/infrastructure/process/spawn-command";

// `gh pr create` が標準出力に出す、プルリクエストの URL の行。
// 標準エラーには、別の URL を含む長い案内の文(`gh event listen` など)が出るので、そちらは読まない。
const PULL_REQUEST_URL =
  /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)$/;

// `gh pr list --json number,url,isCrossRepository,headRefOid` の出力。
const listSchema = z.array(
  z.object({
    number: z.number().int(),
    url: z.string(),
    isCrossRepository: z.boolean(),
    headRefOid: z.string(),
  }),
);

// `gh pr view --json body` の出力。
const bodySchema = z.object({ body: z.string() });

// `gh pr view --json state,mergeable,baseRefName,headRefOid,reviewDecision,autoMergeRequest,mergeCommit` の出力。gh 2.106.0 の `state` は `OPEN`、`MERGED`、`CLOSED` のどれか。
// `mergeable` と `baseRefName` と `headRefOid` と `reviewDecision` と `autoMergeRequest` は、開いている PR のときだけ読む。`mergeCommit` は、マージ済みのときだけ読む。
// マージ済みと閉じ済みの読み取りを、`null` や文字列でない値で巻き込まないよう、型を決めずに受ける。
const stateSchema = z.object({
  state: z.enum(["OPEN", "MERGED", "CLOSED"]),
  mergeable: z.unknown().optional(),
  baseRefName: z.unknown().optional(),
  headRefOid: z.unknown().optional(),
  reviewDecision: z.unknown().optional(),
  autoMergeRequest: z.unknown().optional(),
  mergeCommit: z.unknown().optional(),
});

// マージのコミットの SHA の形。コミットの識別子は 40 桁か 64 桁の16進数である。
const COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

// マージ済みの PR のマージのコミットの SHA。gh は `{"oid": "<SHA>"}` で出す。
// なし、null、オブジェクトでない、`oid` が SHA の形でない、のどれかなら、読めないもの(undefined)として扱う。
function mergeCommitShaOf(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("oid" in value)) {
    return undefined;
  }
  const { oid } = value;
  return typeof oid === "string" && COMMIT_SHA.test(oid) ? oid : undefined;
}

// 開いている PR の `mergeable`。
// 文字列でないか、知らない語か、なければ、衝突の有無が分からないものとして扱う。
function mergeableOf(value: unknown): PullRequestMergeable {
  if (value === "MERGEABLE") return "mergeable";
  return value === "CONFLICTING" ? "conflicting" : "unknown";
}

// 開いている PR の取り込み先のブランチの名前。文字列でないか、空か、なければ、分からないもの(null)として扱う。
function baseRefNameOf(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

// 開いている PR の先頭のコミット。文字列でないか、空か、なければ、分からないもの(null)として扱う。
function headShaOf(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

// 開いている PR が、承認済みか。
// gh は、レビューが要らないか、まだないときの判定を、空の文字列で出す。`CHANGES_REQUESTED` と `REVIEW_REQUIRED` と合わせて、承認でないものとして読む。
// 文字列でないか、ほかの語(GitHub が後から足すものを含む)か、なければ、読めないもの(null)として扱う。承認でないとは言えないため。
function approvedOf(value: unknown): boolean | null {
  if (value === "APPROVED") return true;
  return value === "" ||
    value === "CHANGES_REQUESTED" ||
    value === "REVIEW_REQUIRED"
    ? false
    : null;
}

// 開いている PR に、自動マージが設定されているか。gh は、設定がなければ null を、あればオブジェクトを出す。
// なければ、配列か、ほかの型なら、読めないもの(null)として扱う。設定がないとは言えないため。
function autoMergeOf(value: unknown): boolean | null {
  if (value === null) return false;
  return typeof value === "object" && !Array.isArray(value) ? true : null;
}

// 失敗の理由に入れる標準エラーの最大の文字数。エラーは末尾に出ることが多いので、末尾を残す。
const MAX_STDERR_LENGTH = 2000;

// 動かせなかったときと、終わりが 0 でなかったときの、人が読める理由。
// 標準エラーが空のときは、終了コードを理由にする。
function failureDetail(
  command: string,
  outcome: CommandOutcome | undefined,
): string {
  if (outcome === undefined) {
    return `${command} could not run or did not finish`;
  }
  const stderr = outcome.stderr.trim().slice(-MAX_STDERR_LENGTH);
  return stderr === ""
    ? `${command} failed (exit ${outcome.exitCode})`
    : `${command} failed: ${stderr}`;
}

type Created = { ok: true; number: number; url: string };

// `fullName` のプルリクエストの URL なら、その番号を返す。ほかのリポジトリの URL や、URL でなければ undefined。
// GitHub は大文字と小文字を区別しないので、同じとみなす。
function pullRequestNumber(url: string, fullName: string): number | undefined {
  const [, owner, name, number] = PULL_REQUEST_URL.exec(url) ?? [];
  return number !== undefined &&
    `${owner}/${name}`.toLowerCase() === fullName.toLowerCase()
    ? Number.parseInt(number, 10)
    : undefined;
}

// 標準出力の最初の、`fullName` のプルリクエストの URL の行から、番号と URL を読む。
function parseCreated(stdout: string, fullName: string): Created | undefined {
  for (const line of stdout.split("\n")) {
    const url = line.trim();
    const number = pullRequestNumber(url, fullName);
    if (number !== undefined) return { ok: true, number, url };
  }
  return undefined;
}

// 開いているプルリクエストの一覧から、`fullName` のもので、URL と番号が合い、
// 変更を含むブランチが同じリポジトリにあって、その先頭が `sha` の最初の1つを読む。
// `--head` はブランチの名前だけで絞るので、同じ名前のブランチからのフォークのプルリクエストも並ぶ。
// 読めないか、そのようなものがなければ undefined。
function parseListed(
  stdout: string,
  fullName: string,
  sha: string,
): Created | undefined {
  try {
    const parsed = listSchema.safeParse(JSON.parse(stdout));
    const first = parsed.success
      ? parsed.data.find(
          (entry) =>
            pullRequestNumber(entry.url, fullName) === entry.number &&
            !entry.isCrossRepository &&
            entry.headRefOid === sha,
        )
      : undefined;
    return first === undefined
      ? undefined
      : { ok: true, number: first.number, url: first.url };
  } catch {
    return undefined;
  }
}

function parseBody(stdout: string): string | undefined {
  try {
    const parsed = bodySchema.safeParse(JSON.parse(stdout));
    return parsed.success ? parsed.data.body : undefined;
  } catch {
    return undefined;
  }
}

// 状態が読めれば、ほかの値の有無や型に関わらず答える。
// 開いている PR の `mergeable` が読めなければ `unknown` に、ほかの値が読めなければ null にする(開いていることは確かなため)。
function parseState(stdout: string): PullRequestStatus | undefined {
  try {
    const parsed = stateSchema.safeParse(JSON.parse(stdout));
    if (!parsed.success) return undefined;
    const {
      state,
      mergeable,
      baseRefName,
      headRefOid,
      reviewDecision,
      autoMergeRequest,
      mergeCommit,
    } = parsed.data;
    if (state === "MERGED") {
      const mergeCommitSha = mergeCommitShaOf(mergeCommit);
      return mergeCommitSha === undefined
        ? { state: "merged" }
        : { state: "merged", mergeCommitSha };
    }
    if (state === "CLOSED") return { state: "closed" };
    return {
      state: "open",
      mergeable: mergeableOf(mergeable),
      baseRefName: baseRefNameOf(baseRefName),
      headSha: headShaOf(headRefOid),
      approved: approvedOf(reviewDecision),
      autoMerge: autoMergeOf(autoMergeRequest),
    };
  } catch {
    return undefined;
  }
}

/**
 * ブランチの公開に git を、プルリクエストに `gh` を使う `PullRequestHost` を作る。
 *
 * 認証は、利用者の gh のログインに任せる。
 * ブランチの公開は、そのコマンドの間だけ gh のログインを git に貸す(`remote-auth.ts`)。
 * push は、ファクトリーが作った空の bare リポジトリから、複製のオブジェクトを借りて送る。
 * 複製は、リポジトリの名前からファクトリーが決める。worktree に尋ねない。worktree の `commondir` は、エージェントが書き換えられるため。
 * worktree や複製で動かすと、エージェントが書き換えられる複製の設定を読むため。
 * git にはリポジトリの設定を読ませない方法がなく、`url.<x>.insteadOf` は明示した URL も書き換える。
 * gh の環境は、`childEnv` の許可の一覧に、gh のログインの変数と決まった値(`gh-env.ts`)だけを足して作る。
 * gh は、git の文脈のない一時フォルダで、`-R` を付けて動かす。サーバーを起動したフォルダのリポジトリを読ませないため。
 * 失敗の理由に入れる標準エラーは、末尾の2000文字までにする。
 * 例外は投げない。
 *
 * @param options `command` は実行する gh のパスか名前。テストは偽の gh を渡す。
 *   `reposDir` は複製を置くフォルダ。git の portsと同じもの。
 *   `pushUrl` は `owner/name` から push の先の URL を作る。省くと GitHub の HTTPS の URL。テストは一時フォルダを指す。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを git と gh に写す。
 *   `timeoutMs` は、git と gh のコマンドを1つ諦めるまでのミリ秒。
 *   `registry` があれば、動いているコマンドを登録し、`stopAll` で止められるようにする。
 * @returns プルリクエストの ports。
 */
export function createGhPullRequests(options: {
  readonly command: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly reposDir: string;
  readonly pushUrl?: (fullName: string) => string;
  readonly registry?: ProcessRegistry;
}): PullRequestHost {
  const pushUrl =
    options.pushUrl ??
    ((fullName: string) => `https://github.com/${fullName}.git`);

  function gh(
    args: readonly string[],
    stdin?: string,
  ): Promise<CommandOutcome | undefined> {
    return runCommand([options.command, ...args], {
      cwd: tmpdir(),
      ...(stdin === undefined ? {} : { stdin }),
      env: childEnv(options.env, {
        ...ghLoginEnv(options.env),
        ...GH_PINNED_ENV,
      }),
      timeoutMs: options.timeoutMs,
      registry: options.registry,
    });
  }

  function git(
    args: readonly string[],
    cwd: string,
    env: Record<string, string>,
  ): Promise<CommandOutcome | undefined> {
    return runCommand(["git", ...FACTORY_GIT_CONFIG, ...args], {
      cwd,
      env,
      timeoutMs: options.timeoutMs,
      registry: options.registry,
    });
  }

  // 複製で `git rev-parse` を動かし、答えを読む。読めなければ、失敗の理由を返す。
  async function revParse(
    clone: string,
    args: readonly string[],
  ): Promise<{ ok: true; value: string } | { ok: false; detail: string }> {
    const outcome = await git(
      [`--git-dir=${clone}`, "rev-parse", ...args],
      tmpdir(),
      gitEnv(options.env, false),
    );
    return outcome?.exitCode === 0
      ? { ok: true, value: outcome.stdout.trim() }
      : { ok: false, detail: failureDetail("git rev-parse", outcome) };
  }

  async function createPullRequest(input: {
    readonly fullName: string;
    readonly head: string;
    readonly base: string;
    readonly title: string;
    readonly body: string;
  }): Promise<Created | { ok: false; detail: string }> {
    // 本文は引数に載せず、本人だけが読める一時フォルダのファイルで渡す。長さや特殊な文字に左右されないため。
    const work = mkdtempSync(join(tmpdir(), "afk-pr-"));
    try {
      const bodyFile = join(work, "body.md");
      await Bun.write(bodyFile, input.body);
      const outcome = await gh([
        "pr",
        "create",
        "-R",
        input.fullName,
        "--head",
        input.head,
        "--base",
        input.base,
        "--title",
        input.title,
        "--body-file",
        bodyFile,
      ]);
      if (outcome?.exitCode !== 0) {
        return { ok: false, detail: failureDetail("gh pr create", outcome) };
      }
      return (
        parseCreated(outcome.stdout, input.fullName) ?? {
          ok: false,
          detail: "gh pr create printed no pull request URL",
        }
      );
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  async function findOpen(
    fullName: string,
    head: string,
    sha: string,
  ): Promise<Created | undefined> {
    const outcome = await gh([
      "pr",
      "list",
      "-R",
      fullName,
      "--head",
      head,
      "--state",
      "open",
      // 既定の 30 件では、同じ名前のブランチからのフォークの PR が多いと、ファクトリーの PR が一覧から漏れるため。
      "--limit",
      "100",
      "--json",
      "number,url,isCrossRepository,headRefOid",
    ]);
    return outcome?.exitCode === 0
      ? parseListed(outcome.stdout, fullName, sha)
      : undefined;
  }

  return {
    async push({ fullName, branch, sha }) {
      if (!isFullName(fullName)) {
        return { ok: false, detail: `invalid repository name: ${fullName}` };
      }
      // オブジェクトを借りる複製は、ファクトリーが決めた場所にする。秘密の値の走査と同じ複製である。
      // worktree の `commondir` は、エージェントが書き換えられるので、複製の場所を worktree に尋ねない。
      const common = cloneDir(options.reposDir, fullName);
      // 複製で読むのは、オブジェクトの形式だけ。
      const format = await revParse(common, ["--show-object-format"]);
      if (!format.ok) return format;
      const objectFormat = format.value;
      // 送る一時のリポジトリは、複製のオブジェクトを借りて読む。複製が他のリポジトリを借りていれば、そこまで読みに行く。
      // エージェントは実行の間に複製を書き換えられるので、sync のときだけでなく、送る前にも確かめる。
      if (hasAlternates(common))
        return { ok: false, detail: ALTERNATES_DETAIL };
      const work = mkdtempSync(join(tmpdir(), "afk-push-"));
      try {
        // `--template=` で、利用者の設定のテンプレートを写さない。テンプレートはフックを含みうるため。
        // 複製と同じオブジェクトの形式で作る。利用者の設定の `init.defaultObjectFormat` に従うと、借りたオブジェクトを読めないことがあるため。
        const init = await git(
          [
            "init",
            "--quiet",
            "--bare",
            "--template=",
            `--object-format=${objectFormat}`,
            work,
          ],
          tmpdir(),
          gitEnv(options.env, false),
        );
        if (init?.exitCode !== 0) {
          return { ok: false, detail: failureDetail("git init", init) };
        }
        // 明示の対応で、利用者の設定の `push.default` に左右されず、このブランチだけを同じ名前で送る。
        // `--no-recurse-submodules` は、利用者の設定の `push.recurseSubmodules` で、ほかのリポジトリを送らないため。
        const outcome = await git(
          [
            `--git-dir=${work}`,
            ...REMOTE_AUTH,
            "push",
            "--quiet",
            "--no-verify",
            "--no-recurse-submodules",
            "--",
            pushUrl(fullName),
            `${sha}:refs/heads/${branch}`,
          ],
          work,
          gitEnv(options.env, true, {
            GIT_ALTERNATE_OBJECT_DIRECTORIES: join(common, "objects"),
          }),
        );
        return outcome?.exitCode === 0
          ? { ok: true, detail: "" }
          : { ok: false, detail: failureDetail("git push", outcome) };
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    },

    async create(input) {
      const created = await createPullRequest(input);
      if (created.ok) return { ...created, reused: false };
      // 作れなかったときは、同じブランチの開いているプルリクエストが既にないかを確かめる。
      // 作った後に時間切れになった場合や、前の実行が作っていた場合も、それを答えにして進められる。
      const open = await findOpen(input.fullName, input.head, input.sha);
      return open === undefined ? created : { ...open, reused: true };
    },

    findOpen,

    async rewriteBody({ fullName, number, rewrite }) {
      const viewed = await gh([
        "pr",
        "view",
        String(number),
        "-R",
        fullName,
        "--json",
        "body",
      ]);
      if (viewed?.exitCode !== 0) {
        return { ok: false, detail: failureDetail("gh pr view", viewed) };
      }
      const body = parseBody(viewed.stdout);
      if (body === undefined) {
        return { ok: false, detail: "gh pr view printed no body" };
      }
      // 本文は引数に載せず、標準入力で渡す。長さや特殊な文字に左右されないため。
      const edited = await gh(
        ["pr", "edit", String(number), "-R", fullName, "--body-file", "-"],
        rewrite(body),
      );
      if (edited?.exitCode === 0) return { ok: true, detail: "" };
      // gh が終わりを返さなかったとき(時間切れ、止められた、動かせなかった)は、GitHub が書いた後かもしれない。
      return {
        ok: false,
        detail: failureDetail("gh pr edit", edited),
        ...(edited === undefined ? { unconfirmed: true } : {}),
      };
    },

    async close({ fullName, number }) {
      // ブランチを消す `--delete-branch` と、コメントを付ける `--comment` は渡さない。閉じるだけにするため。
      const closed = await gh(["pr", "close", String(number), "-R", fullName]);
      if (closed?.exitCode === 0) return { ok: true, detail: "" };
      // gh が終わりを返さなかったとき(時間切れ、止められた)は、GitHub が閉じた後かもしれない。
      return {
        ok: false,
        detail: failureDetail("gh pr close", closed),
        unconfirmed: closed === undefined,
      };
    },

    async state(fullName, number) {
      const outcome = await gh([
        "pr",
        "view",
        String(number),
        "-R",
        fullName,
        "--json",
        "state,mergeable,baseRefName,headRefOid,reviewDecision,autoMergeRequest,mergeCommit",
      ]);
      return outcome?.exitCode === 0 ? parseState(outcome.stdout) : undefined;
    },
  };
}
