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
import { runCommand } from "@/server/infrastructure/process/spawn-command";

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
function ghEnv(): Record<string, string> {
  const userEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        !OMITTED_ENV.has(entry[0]) && entry[1] !== undefined,
    ),
  );
  return { ...userEnv, ...PINNED_ENV };
}

// `isFork` と `parent` は、名前だけの入力で2つ以上見つかったときに、候補にフォークの元を添えるために読む。
const VIEW_FIELDS = "nameWithOwner,isFork,parent";

// `--` はオプションの後ろに置く。前に置くと、`--json` まで引数として扱われるため。
function repoViewArgs(reference: string): string[] {
  return ["repo", "view", "--json", VIEW_FIELDS, "--", reference];
}

// 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
// サーバーが動いている間は、gh は自分で終わるか、時間切れで止まる。
// サーバー自身が止まると、時間切れのタイマーも一緒に止まり、gh は自分で終わるまで動き続ける。
// 読むだけの短い呼び出しなので、止めずに終わるのを待つ。
function runGh(
  command: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<GhOutcome | undefined> {
  return runCommand([command, ...args], {
    cwd: tmpdir(),
    env: ghEnv(),
    timeoutMs,
  });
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
