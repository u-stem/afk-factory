import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import type {
  PullRequestHost,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import type { GhFailure } from "@/server/domain/gh-failure";
import { isFullName } from "@/server/domain/repository-name";
import { GH_PINNED_ENV, ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import {
  countedFailureOfText,
  EXIT_AUTH_REQUIRED,
  NETWORK_TEXT,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import { createGhPullRequestStates } from "@/server/infrastructure/gh/gh-pull-request-states";
import { statusOf } from "@/server/infrastructure/gh/gh-pull-request-status";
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
import { privateTemp } from "@/server/infrastructure/private-temp";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  type CommandOutcome,
  type CommandResult,
  runCommand,
  runCommandResult,
} from "@/server/infrastructure/process/spawn-command";

/**
 * PR の作成を、一時的な失敗のあとに試し直すまでの待ちのミリ秒。
 *
 * 長さが試し直しの回数で、1回目と合わせて、長さに1を足した回数まで試す。
 * 一時的な失敗は、GitHub の 5xx、時間切れ、つながらないことである。
 * GitHub の障害は数十秒で戻ることが多いので、間を広げて2回だけ試し直す。
 *
 * 時間切れが続くと、最悪で約12分40秒かかる。
 * 作成と一覧が3回ずつ、それぞれ `publishTimeoutMs`(2分)で時間切れになり、待ちの40秒が加わるためである。
 * この長さは受け入れる。
 * 時間切れが続くのはまれで、失敗にすると、実行を最初から流し直す費用がかかるためである。
 * この段は一時停止と中止を受けない(`enterCritical` の後)。
 * 待ちを切るのは、登録の `stopAll`(サーバーを止めるときと差し替えるとき)だけである。
 */
const CREATE_RETRY_DELAYS_MS: readonly number[] = [10_000, 30_000];

/**
 * ファイルを添えたコメントを書く gh を、諦めるまでのミリ秒。
 *
 * 録画は 50 MiB、画像は合わせて 48 MiB までになるので、ほかの gh(`timeoutMs`)より長く待つ。
 * この段は一時停止と中止を受けない(`enterCritical` の後)ので、長くしすぎない。
 */
const ATTACH_TIMEOUT_MS = 5 * 60_000;

/**
 * リポジトリの所有者が無料プランのときに、GitHub が受け取る動画の大きさ(バイト)。有料プランなら 100 MB である。
 *
 * 公式の文書(Attaching files)の 10 MB を、小さいほうの読み方(1 MB を100万バイトとする)で数える。
 * 所有者のプランは確かめないので、送る前には断らず、失敗した後の手がかりにだけ使う。
 */
const FREE_PLAN_VIDEO_BYTES = 10_000_000;

// GitHub が動画として受け取るファイルの拡張子。
const VIDEO_NAME = /\.(mp4|mov|webm)$/i;

// 動画の大きさが、添えられなかった理由かもしれないことを伝える文。無料プランの上限を超えた動画でなければ空。
// 有料プランでも、投稿する人によっては同じ大きさで断られるので、プランだけを理由にしない。
function videoSizeHint(name: string, bytes: number): string {
  return VIDEO_NAME.test(name) && bytes > FREE_PLAN_VIDEO_BYTES
    ? ` (${name} is ${bytes} bytes; if nothing above explains the failure, the size may: GitHub can reject a video over 10 MB, depending on the plan of the repository owner and your access)`
    : "";
}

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

// `gh pr view --json comments` の出力。
const commentsSchema = z.object({
  comments: z.array(
    z.object({ body: z.string(), viewerDidAuthor: z.boolean() }),
  ),
});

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

// ラベルの名前の形。`-f` で渡す値に、改行や制御文字を通さない。ファクトリーが作る名前は、これに収まる(`issueLabelName`)。
const LABEL_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,49}$/;

type Created = { ok: true; number: number; url: string };

// 作れなかったときの理由。`transient` は、試し直せば通るかもしれない失敗のとき true。
type CreateFailure = { ok: false; detail: string; transient: boolean };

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

// ログインしているユーザーが書いた、`marker` を含むコメントがあるか。読めなければ undefined。
function parseCommented(stdout: string, marker: string): boolean | undefined {
  try {
    const parsed = commentsSchema.safeParse(JSON.parse(stdout));
    return parsed.success
      ? parsed.data.comments.some(
          (comment) => comment.viewerDidAuthor && comment.body.includes(marker),
        )
      : undefined;
  } catch {
    return undefined;
  }
}

function parseState(stdout: string): PullRequestStatus | undefined {
  try {
    return statusOf(JSON.parse(stdout));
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
 *   `reposDir` は複製を置くフォルダ。git の ports と同じもの。
 *   `pushUrl` は `owner/name` から push の先の URL を作る。省くと GitHub の HTTPS の URL。テストは一時フォルダを指す。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを git と gh に写す。
 *   `timeoutMs` は、git と gh のコマンドを1つ諦めるまでのミリ秒。
 *   `registry` があれば、動いているコマンドを登録し、`stopAll` で止められるようにする。
 *   `retryDelaysMs` は、PR の作成を試し直すまでの待ち。省くと `CREATE_RETRY_DELAYS_MS`。テストは待たない値を渡す。
 *   `attachTimeoutMs` は、ファイルを添えたコメントを書く gh を諦めるまでのミリ秒。省くと `ATTACH_TIMEOUT_MS`。
 *   `log` は、試し直したことの1行の記録の出し先。省くと出さない。
 *   `onUnread` は、`findOpen`、`state`、`states` が GitHub を読めなかったことを、1回の呼び出しにつき1度まで渡す先。
 *   この3つの答えは、読めなかったことと、ないことを見分けられないためである。省くと渡さない。
 *   `findOpen` と `state` は、GitHub が HTTP の 4xx で断ったこと(401 と回数の上限を除く)を渡さない。
 * @returns プルリクエストの ports。
 */
export function createGhPullRequests(options: {
  readonly command: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly reposDir: string;
  readonly pushUrl?: (fullName: string) => string;
  readonly registry?: ProcessRegistry;
  readonly retryDelaysMs?: readonly number[];
  readonly attachTimeoutMs?: number;
  readonly log?: (message: string) => void;
  readonly onUnread?: ((failure: GhFailure) => void) | undefined;
}): PullRequestHost {
  const pushUrl =
    options.pushUrl ??
    ((fullName: string) => `https://github.com/${fullName}.git`);

  const retryDelaysMs = options.retryDelaysMs ?? CREATE_RETRY_DELAYS_MS;
  const attachTimeoutMs = options.attachTimeoutMs ?? ATTACH_TIMEOUT_MS;
  const log = options.log ?? (() => {});
  const onUnread = options.onUnread ?? (() => {});

  // 読めなかった理由。終了コードが 0 なら、答えの形を読めなかった。GitHub が相手の側の理由で断っただけなら undefined。
  function unreadReason(result: CommandResult): GhFailure | undefined {
    if (result === "not_started") return "gh_missing";
    if (result === "stopped") return "gh_timeout";
    if (result.exitCode === EXIT_AUTH_REQUIRED) return "gh_unauthenticated";
    return result.exitCode === 0
      ? "gh_unexpected"
      : countedFailureOfText(result.stderr, usesEnvToken(options.env));
  }

  function ghOptions(
    stdin?: string,
    registry: ProcessRegistry | undefined = options.registry,
  ) {
    return {
      cwd: privateTemp(),
      ...(stdin === undefined ? {} : { stdin }),
      env: childEnv(options.env, {
        ...ghLoginEnv(options.env),
        ...GH_PINNED_ENV,
      }),
      timeoutMs: options.timeoutMs,
      registry,
    };
  }

  function gh(
    args: readonly string[],
    stdin?: string,
    registry?: ProcessRegistry,
  ): Promise<CommandOutcome | undefined> {
    return runCommand([options.command, ...args], ghOptions(stdin, registry));
  }

  // `gh` と同じだが、動かせなかった理由も返す。
  function ghResult(
    args: readonly string[],
    registry?: ProcessRegistry,
  ): Promise<CommandResult> {
    return runCommandResult(
      [options.command, ...args],
      ghOptions(undefined, registry),
    );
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
      privateTemp(),
      gitEnv(options.env, false),
    );
    return outcome?.exitCode === 0
      ? { ok: true, value: outcome.stdout.trim() }
      : { ok: false, detail: failureDetail("git rev-parse", outcome) };
  }

  // 登録を包み、`stopAll` で止めたかを `stopped` で読めるようにする。
  // `stopAll` で止めたのか、時間切れで止めたのかを見分けるため。どちらでも `runCommand` は同じ答えを返す。
  // 待ちは `pause` で、包んだ登録に終わらせ方を預ける。
  function watchedRegistry() {
    const registry = options.registry;
    const watch = {
      stopped: false,
      registry:
        registry === undefined
          ? undefined
          : {
              ...registry,
              track: (
                stop: () => void,
                pid: number,
                trackOptions?: { readonly background?: boolean },
              ) =>
                registry.track(
                  () => {
                    watch.stopped = true;
                    stop();
                  },
                  pid,
                  trackOptions,
                ),
              trackWait: (stop: () => void) =>
                registry.trackWait(() => {
                  watch.stopped = true;
                  stop();
                }),
            },
    };
    return watch;
  }

  // `delayMs` だけ待つ。登録の `stopAll` が来たら、待ちを切って、すぐ戻る。
  async function pause(
    delayMs: number,
    registry: ProcessRegistry | undefined,
  ): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    const timer = setTimeout(resolve, delayMs);
    const untrack = registry?.trackWait(() => {
      clearTimeout(timer);
      resolve();
    });
    await promise;
    untrack?.();
  }

  async function createPullRequest(
    input: {
      readonly fullName: string;
      readonly head: string;
      readonly base: string;
      readonly title: string;
      readonly body: string;
    },
    watch: ReturnType<typeof watchedRegistry>,
  ): Promise<Created | CreateFailure> {
    // 本文は引数に載せず、本人だけが読める一時フォルダのファイルで渡す。長さや特殊な文字に左右されないため。
    const work = mkdtempSync(join(privateTemp(), "afk-pr-"));
    try {
      const bodyFile = join(work, "body.md");
      await Bun.write(bodyFile, input.body);
      const result = await runCommandResult(
        [
          options.command,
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
        ],
        ghOptions(undefined, watch.registry),
      );
      // 時間切れは、GitHub が答えなかっただけかもしれないので、一時的とみなす。
      // 登録が止めたときは、サーバーを止めるか差し替えるところなので、試し直さず、待ちも入れない。
      if (typeof result === "string") {
        return {
          ok: false,
          detail: failureDetail("gh pr create", undefined),
          transient: result === "stopped" && !watch.stopped,
        };
      }
      if (result.exitCode !== 0) {
        return {
          ok: false,
          detail: failureDetail("gh pr create", result),
          transient: NETWORK_TEXT.test(result.stderr),
        };
      }
      return (
        parseCreated(result.stdout, input.fullName) ?? {
          ok: false,
          detail: "gh pr create printed no pull request URL",
          transient: false,
        }
      );
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  // `unread` は、GitHub を読めなかったときに呼ぶ。
  async function findOpen(
    fullName: string,
    head: string,
    sha: string,
    unread: (failure: GhFailure) => void,
    registry?: ProcessRegistry,
  ): Promise<Created | undefined> {
    const result = await ghResult(
      [
        "pr",
        "list",
        "-R",
        fullName,
        "--head",
        head,
        "--state",
        "open",
        // 既定の30件では、同じ名前のブランチからのフォークの PR が多いと、ファクトリーの PR が一覧から漏れるため。
        "--limit",
        "100",
        "--json",
        "number,url,isCrossRepository,headRefOid",
      ],
      registry,
    );
    if (typeof result !== "string" && result.exitCode === 0) {
      return parseListed(result.stdout, fullName, sha);
    }
    const reason = unreadReason(result);
    if (reason !== undefined) unread(reason);
    return undefined;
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
      const work = mkdtempSync(join(privateTemp(), "afk-push-"));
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
          privateTemp(),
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
      const attempts = retryDelaysMs.length + 1;
      // 試し直しの全体で、登録が止めたかを1つの印で持つ。
      // 登録が止めたときは、サーバーを止めるか差し替えるところなので、試し直さず、待ちも入れない。
      const watch = watchedRegistry();
      for (let attempt = 1; ; attempt++) {
        const created = await createPullRequest(input, watch);
        if (created.ok) return { ...created, reused: false };
        // 作れなかったときは、同じブランチの開いているプルリクエストが既にないかを確かめる。
        // 作った後に時間切れになった場合や、前の実行が作っていた場合も、それを答えにして進められる。
        // 試し直す前にも確かめるので、作れていたものを二重に作らない。
        const open = await findOpen(
          input.fullName,
          input.head,
          input.sha,
          // 作れなかったことの答えだけを、1件と数える。
          () => {},
          watch.registry,
        );
        if (open !== undefined) return { ...open, reused: true };
        const failed: { ok: false; detail: string } = {
          ok: false,
          detail:
            attempt === 1
              ? created.detail
              : `${created.detail} (after ${attempt} attempts)`,
        };
        const delayMs = retryDelaysMs[attempt - 1];
        if (!created.transient || delayMs === undefined || watch.stopped) {
          return failed;
        }
        // 標準エラーが何行でも、記録を1行に保つ。
        const reason = created.detail.replace(/\s*\n\s*/g, " ");
        log(
          `gh pr create failed transiently for ${input.fullName} ${input.head} (attempt ${attempt}/${attempts}); retrying in ${delayMs} ms: ${reason}`,
        );
        await pause(delayMs, watch.registry);
        // 待ちの間に止められたら、作り直さず、最後の失敗の理由で返す。
        if (watch.stopped) return failed;
      }
    },

    findOpen: (fullName, head, sha) => findOpen(fullName, head, sha, onUnread),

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

    async addLabel({ fullName, number, label }) {
      if (!isFullName(fullName)) {
        return { ok: false, detail: `invalid repository: ${fullName}` };
      }
      if (!LABEL_NAME.test(label)) {
        return {
          ok: false,
          detail: `invalid label name: ${JSON.stringify(label)}`,
        };
      }
      // Issue の API は、PR にも使える。ラベルを足すだけで、付いているほかのラベルは置き換えない。
      const added = await gh([
        "api",
        "--method",
        "POST",
        `repos/${fullName}/issues/${number}/labels`,
        "-f",
        `labels[]=${label}`,
      ]);
      return added?.exitCode === 0
        ? { ok: true, detail: "" }
        : { ok: false, detail: failureDetail("gh api", added) };
    },

    async commentWithFiles({ fullName, number, body, marker, files }) {
      const viewed = await gh([
        "pr",
        "view",
        String(number),
        "-R",
        fullName,
        "--json",
        "comments",
      ]);
      if (viewed?.exitCode !== 0) {
        return { ok: false, detail: failureDetail("gh pr view", viewed) };
      }
      const commented = parseCommented(viewed.stdout, marker);
      if (commented === undefined) {
        return { ok: false, detail: "gh pr view printed no comments" };
      }
      if (commented) return { ok: true, detail: "" };
      // 本人だけが読める一時フォルダに写して渡す。元のファイルは、リポジトリのコマンドが差し替えられる場所にあるため。
      // 本文の参照は、本文のファイルのフォルダから読まれるので、同じフォルダに置く。
      let work: string | undefined;
      try {
        work = mkdtempSync(join(privateTemp(), "afk-comment-"));
        const attached: string[] = [];
        let sizeHint = "";
        for (const { name, open } of files) {
          const data = await open();
          if (data === undefined) {
            return { ok: false, detail: `could not read ${name}` };
          }
          const path = join(work, name);
          const bytes = await Bun.write(path, new Response(data));
          sizeHint += videoSizeHint(name, bytes);
          attached.push("--attach", path);
        }
        const bodyFile = join(work, "body.md");
        await Bun.write(bodyFile, body);
        const written = await runCommand(
          [
            options.command,
            "pr",
            "comment",
            String(number),
            "-R",
            fullName,
            "--body-file",
            bodyFile,
            ...attached,
          ],
          { ...ghOptions(), timeoutMs: attachTimeoutMs },
        );
        // gh は、途中のファイルで失敗すると、それまでのファイルでコメントを書き、0 以外で終わる。
        if (written?.exitCode === 0) return { ok: true, detail: "" };
        // gh が終わらなかったとき(時間切れなど)は、GitHub が断ったのではないので、大きさの手がかりを足さない。
        // 通信やログインの失敗は、添付のときの gh の文を確かめていないので見分けず、手がかりの文で、ほかの原因もありうると伝える。
        return {
          ok: false,
          detail: `${failureDetail("gh pr comment", written)}${written === undefined ? "" : sizeHint}`,
        };
      } catch (error) {
        return {
          ok: false,
          detail: `could not copy the files to attach: ${String(error)}`,
        };
      } finally {
        if (work !== undefined) rmSync(work, { recursive: true, force: true });
      }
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
      const result = await ghResult([
        "pr",
        "view",
        String(number),
        "-R",
        fullName,
        "--json",
        "state,mergeable,baseRefName,headRefOid,reviewDecision,autoMergeRequest,mergeCommit",
      ]);
      const status =
        typeof result !== "string" && result.exitCode === 0
          ? parseState(result.stdout)
          : undefined;
      const reason = status === undefined ? unreadReason(result) : undefined;
      if (reason !== undefined) onUnread(reason);
      return status;
    },

    states: createGhPullRequestStates({
      command: options.command,
      env: options.env,
      timeoutMs: options.timeoutMs,
      registry: options.registry,
      onUnread,
    }),
  };
}
