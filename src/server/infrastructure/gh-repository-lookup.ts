import { tmpdir } from "node:os";

import type { GithubRepositoryLookup } from "@/server/application/ports/github-repository-lookup";
import { remainingMs } from "@/server/infrastructure/deadline";
import {
  type GhOutcome,
  judgeAuthStatus,
  judgeRepoView,
  usesEnvToken,
  withAuthStatus,
} from "@/server/infrastructure/gh-outcome";

// 利用者の環境に上書きして、gh に渡す値。
// GH_HOST は、利用者の GH_HOST が GitHub Enterprise を指していても、github.com で解決するため。
// GH_PROMPT_DISABLED は、サーバーの中で対話を待たせないため。
// LC_ALL は、見分けに使う標準エラーの文言を、訳させないため。
// NO_COLOR と CLICOLOR_FORCE は、利用者が色を強いていても、`--json` の出力に色を付けさせないため。
// gh 2.106.0 は CLICOLOR_FORCE=1 のとき、パイプでも JSON に色を付け、NO_COLOR だけでは止まらない。
// GH_TELEMETRY は、ファクトリーが裏で呼ぶ gh から、利用の情報を送らせないため。DO_NOT_TRACK より優先される。
const PINNED_ENV = {
  GH_HOST: "github.com",
  GH_PROMPT_DISABLED: "1",
  LC_ALL: "C",
  NO_COLOR: "1",
  CLICOLOR_FORCE: "0",
  GH_TELEMETRY: "false",
};

// 利用者の環境から、gh に渡さずに外す値。
// GH_FORCE_TTY は、パイプでも端末として振る舞わせ、JSON に色を付けさせ、ページャーなども動かす。
// gh 2.106.0 では、CLICOLOR_FORCE=0 を渡しても GH_FORCE_TTY の色は止まらない。
const OMITTED_ENV: ReadonlySet<string> = new Set(["GH_FORCE_TTY"]);

// `--hostname` は、利用者が GitHub Enterprise にもログインしていても、そちらの状態を混ぜないため。
// `--active` は、`repo view` が使ったアカウントだけを確かめるため。
// 同じホストに別のアカウントもあると、そのトークンが使えないだけで 1 で終わってしまう。
// `--active` は gh 2.57.0 から使える。gh は PATH から探すので、それより古い gh では知らない引数として 1 で終わり、
// ログインしていないと答えてしまう。mise.toml は 2.106.0 に固定している。
const AUTH_STATUS_ARGS = [
  "auth",
  "status",
  "--hostname",
  "github.com",
  "--active",
];

// それ以外のサーバーの環境は、そのまま gh に渡す。
// Bun が .env から読み込んだ GITHUB_TOKEN や GH_TOKEN も含む。認証を gh に任せるため。
function ghEnv(): Record<string, string | undefined> {
  const userEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !OMITTED_ENV.has(name)),
  );
  return { ...userEnv, ...PINNED_ENV };
}

// `isFork` と `parent` は、名前だけの入力で2つ以上見つかったときに、候補にフォークの元を添えるために読む。
const VIEW_FIELDS = "nameWithOwner,isFork,parent";

// `--` はオプションの後ろに置く。前に置くと、`--json` まで引数として扱われるため。
function repoViewArgs(reference: string): string[] {
  return ["repo", "view", "--json", VIEW_FIELDS, "--", reference];
}

// 引数は配列で渡し、シェルを通さない。
// 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
// 時間切れのときに子孫ごと止められるよう、gh を自分のプロセスグループの長として起動する(`detached` は setsid を呼ぶ)。
// 別のセッションになるので、サーバーの端末の Ctrl-C は、問い合わせ中の gh に届かない。
// サーバーが動いている間は、gh は自分で終わるか、時間切れで止まる。
// サーバー自身が止まると、時間切れのタイマーも一緒に止まり、gh は自分で終わるまで動き続ける。
// 読むだけの短い呼び出しなので、止めずに終わるのを待つ。
// gh が見つからないときは、Bun.spawn が同期で例外を投げる。
function spawnGh(command: string, args: readonly string[]) {
  try {
    return Bun.spawn([command, ...args], {
      cwd: tmpdir(),
      detached: true,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: ghEnv(),
    });
  } catch {
    return undefined;
  }
}

type GhProcess = NonNullable<ReturnType<typeof spawnGh>>;

// gh と、同じプロセスグループに残った子孫を、まとめて止める。
function killGroup(child: GhProcess): void {
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // グループに誰も残っていなければ ESRCH になる(子孫が自分で別のセッションに移った場合など)。
    // 自分で起動したグループに SIGKILL を送るので、ほかの失敗は起きない。止める相手がいないだけなので、無視する。
  }
}

async function readOutcome(child: GhProcess): Promise<GhOutcome> {
  // 出力を読み終える前に終わりを待つと、出力が多いときにパイプが詰まるので、同時に待つ。
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
}

// gh を1回動かし、`timeoutMs` ミリ秒までに読み終えた結果を返す。
// 動かせなかったときと、間に合わなかったときは `undefined` を返す。
// 上限は、gh の終わりではなく、出力を読み終えるまでにかける。
// gh の孫のプロセスが標準出力を持ったまま残ると、gh が終わっても読み終わらず、要求が返らなくなるため。
// 時間が来たら、gh を孫のプロセスごと止め、出力を待たずに諦める。
async function runGh(
  command: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<GhOutcome | undefined> {
  const child = spawnGh(command, args);
  if (child === undefined) return undefined;
  const { promise: deadline, resolve } = Promise.withResolvers<undefined>();
  const timer = setTimeout(() => {
    killGroup(child);
    resolve(undefined);
  }, timeoutMs);
  try {
    return await Promise.race([readOutcome(child), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `gh repo view` で、GitHub のリポジトリの正式な名前とフォークの元を問い合わせる `GithubRepositoryLookup` を作る。
 *
 * 認証は `gh` に任せる。
 * 問い合わせる `owner/name` が複数あれば、gh を同時に動かす。
 * gh はログインしていなくても公開のリポジトリを読め、それ以外は「ない」と答える。
 * そこで「ない」の答えが1つでもあれば、`gh auth status` でログインの状態を1回だけ確かめる。どれも見つかれば呼ばない。
 * 例外は投げず、動かせないときと時間切れのときは `gh_unavailable` を返す。
 *
 * @param options `command` は実行する gh のパスか名前。
 *   `timeoutMs` は、問い合わせ全体を諦めるまでのミリ秒。同時に動かす gh も、`gh auth status` も、合わせてこの時間に収める。
 *   どちらも `main.ts` が既定を渡し、テストは偽の gh と短い時間を渡す。
 * @returns 問い合わせの ports。
 */
export function createGhRepositoryLookup(options: {
  readonly command: string;
  readonly timeoutMs: number;
}): GithubRepositoryLookup {
  return {
    async lookup(references) {
      const giveUpAt = performance.now() + options.timeoutMs;
      // 時間が残っていなければ、gh を起動せずに、間に合わなかったとみなす。
      const run = async (args: readonly string[]) => {
        const left = remainingMs(giveUpAt, performance.now());
        return left === undefined
          ? undefined
          : runGh(options.command, args, left);
      };
      const envToken = usesEnvToken(ghEnv());
      // 上限は全体で1つなので、遅い gh が1つあっても、要求全体は上限で返る。
      const views = await Promise.all(
        references.map(async (reference) =>
          judgeRepoView(await run(repoViewArgs(reference)), envToken),
        ),
      );
      if (!views.some((view) => !view.ok && view.reason === "not_found")) {
        return views;
      }
      return withAuthStatus(
        views,
        judgeAuthStatus(await run(AUTH_STATUS_ARGS)),
      );
    },
  };
}
