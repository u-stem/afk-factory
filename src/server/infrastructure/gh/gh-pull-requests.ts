import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import type {
  PullRequestHost,
  PullRequestState,
} from "@/server/application/ports/pull-request-host";
import { GH_PINNED_ENV, ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import { gitEnv, REMOTE_AUTH } from "@/server/infrastructure/git/remote-auth";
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

// `gh pr list --json number,url` の出力。
const listSchema = z.array(
  z.object({ number: z.number().int(), url: z.string() }),
);

// `gh pr view --json state` の出力。gh 2.106.0 は `OPEN`、`MERGED`、`CLOSED` のどれかを返す。
const stateSchema = z.object({ state: z.enum(["OPEN", "MERGED", "CLOSED"]) });

const STATES: Readonly<Record<"OPEN" | "MERGED" | "CLOSED", PullRequestState>> =
  { OPEN: "open", MERGED: "merged", CLOSED: "closed" };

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

// 標準出力の最初の URL の行から、番号と URL を読む。
// 作る先の `fullName` と違うリポジトリの URL は読まない。GitHub は大文字と小文字を区別しないので、同じとみなす。
function parseCreated(stdout: string, fullName: string): Created | undefined {
  for (const line of stdout.split("\n")) {
    const url = line.trim();
    const [, owner, name, number] = PULL_REQUEST_URL.exec(url) ?? [];
    if (
      number !== undefined &&
      `${owner}/${name}`.toLowerCase() === fullName.toLowerCase()
    ) {
      return { ok: true, number: Number.parseInt(number, 10), url };
    }
  }
  return undefined;
}

// 開いているプルリクエストの一覧から、最初の1つを読む。読めないか空なら undefined。
function parseListed(stdout: string): Created | undefined {
  try {
    const parsed = listSchema.safeParse(JSON.parse(stdout));
    const first = parsed.success ? parsed.data[0] : undefined;
    return first === undefined ? undefined : { ok: true, ...first };
  } catch {
    return undefined;
  }
}

function parseState(stdout: string): PullRequestState | undefined {
  try {
    const parsed = stateSchema.safeParse(JSON.parse(stdout));
    return parsed.success ? STATES[parsed.data.state] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * ブランチの公開に git を、プルリクエストに `gh` を使う `PullRequestHost` を作る。
 *
 * 認証は、利用者の gh のログインに任せる。
 * ブランチの公開は、そのコマンドの間だけ gh のログインを git に貸す(`remote-auth.ts`)。
 * gh の環境は、`childEnv` の許可の一覧に、gh のログインの変数と決まった値(`gh-env.ts`)だけを足して作る。
 * gh は、git の文脈のない一時フォルダで、`-R` を付けて動かす。サーバーを起動したフォルダのリポジトリを読ませないため。
 * 失敗の理由に入れる標準エラーは、末尾の2000文字までにする。
 * 例外は投げない。
 *
 * @param options `command` は実行する gh のパスか名前。テストは偽の gh を渡す。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを git と gh に写す。
 *   `timeoutMs` は、git と gh のコマンドを1つ諦めるまでのミリ秒。
 *   `registry` があれば、動いているコマンドを登録し、`stopAll` で止められるようにする。
 * @returns プルリクエストの ports。
 */
export function createGhPullRequests(options: {
  readonly command: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly registry?: ProcessRegistry;
}): PullRequestHost {
  function gh(args: readonly string[]): Promise<CommandOutcome | undefined> {
    return runCommand([options.command, ...args], {
      cwd: tmpdir(),
      env: childEnv(options.env, {
        ...ghLoginEnv(options.env),
        ...GH_PINNED_ENV,
      }),
      timeoutMs: options.timeoutMs,
      registry: options.registry,
    });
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
      "--json",
      "number,url",
    ]);
    return outcome?.exitCode === 0 ? parseListed(outcome.stdout) : undefined;
  }

  return {
    async push(worktree, branch) {
      // 明示の対応で、利用者の設定の `push.default` に左右されず、このブランチだけを同じ名前で送る。
      const ref = `refs/heads/${branch}`;
      const outcome = await runCommand(
        [
          "git",
          ...REMOTE_AUTH,
          "push",
          "--quiet",
          "--",
          "origin",
          `${ref}:${ref}`,
        ],
        {
          cwd: worktree,
          env: gitEnv(options.env, true),
          timeoutMs: options.timeoutMs,
          registry: options.registry,
        },
      );
      return outcome?.exitCode === 0
        ? { ok: true, detail: "" }
        : { ok: false, detail: failureDetail("git push", outcome) };
    },

    async create(input) {
      const created = await createPullRequest(input);
      if (created.ok) return created;
      // 作れなかったときは、同じブランチの開いているプルリクエストが既にないかを確かめる。
      // 作った後に時間切れになった場合や、前の実行が作っていた場合も、それを答えにして進められる。
      return (await findOpen(input.fullName, input.head)) ?? created;
    },

    async state(fullName, number) {
      const outcome = await gh([
        "pr",
        "view",
        String(number),
        "-R",
        fullName,
        "--json",
        "state",
      ]);
      return outcome?.exitCode === 0 ? parseState(outcome.stdout) : undefined;
    },
  };
}
