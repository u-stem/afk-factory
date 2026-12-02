import { tmpdir } from "node:os";

import { z } from "zod";

import type { GithubRepositoryLookup } from "@/server/application/ports/github-repository-lookup";
import type { RepositoryLookupResult } from "@/server/domain/repository";

// gh 2.106.0 で確かめた、終了コードの意味。
const EXIT_OK = 0;
const EXIT_FAILED = 1;
const EXIT_AUTH_REQUIRED = 4;

// リポジトリがないか、読む権限がないときに、gh が標準エラーに出す文。LC_ALL=C で訳させない。
const NOT_FOUND_MESSAGE = "Could not resolve to a Repository";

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

// それ以外のサーバーの環境は、そのまま gh に渡す。
// Bun が .env から読み込んだ GITHUB_TOKEN や GH_TOKEN も含む。認証を gh に任せるため。
function ghEnv(): Record<string, string | undefined> {
  const userEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !OMITTED_ENV.has(name)),
  );
  return { ...userEnv, ...PINNED_ENV };
}

const viewSchema = z.object({ nameWithOwner: z.string() });

const UNAVAILABLE: RepositoryLookupResult = {
  ok: false,
  reason: "gh_unavailable",
};

// 引数は配列で渡し、シェルを通さない。
// `--` はオプションの後ろに置く。前に置くと、`--json` まで引数として扱われるため。
// 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
// 時間切れのときに子孫ごと止められるよう、gh を自分のプロセスグループの長として起動する(`detached` は setsid を呼ぶ)。
// 別のセッションになるので、サーバーの端末の Ctrl-C は、問い合わせ中の gh に届かない。
// サーバーが動いている間は、gh は自分で終わるか、時間切れで止まる。
// サーバー自身が止まると、時間切れのタイマーも一緒に止まり、gh は自分で終わるまで動き続ける。
// 読むだけの短い呼び出しなので、止めずに終わるのを待つ。
// gh が見つからないときは、Bun.spawn が同期で例外を投げる。
function spawnGh(command: string, reference: string) {
  try {
    return Bun.spawn(
      [command, "repo", "view", "--json", "nameWithOwner", "--", reference],
      {
        cwd: tmpdir(),
        detached: true,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        env: ghEnv(),
      },
    );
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

// 名前が `owner/name` の形かは、domain の `judgeRepositoryLookup` が確かめる。
function parseView(stdout: string): RepositoryLookupResult {
  try {
    const parsed = viewSchema.safeParse(JSON.parse(stdout));
    return parsed.success
      ? { ok: true, fullName: parsed.data.nameWithOwner }
      : UNAVAILABLE;
  } catch {
    return UNAVAILABLE;
  }
}

async function readResult(child: GhProcess): Promise<RepositoryLookupResult> {
  // 出力を読み終える前に終わりを待つと、出力が多いときにパイプが詰まるので、同時に待つ。
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode === EXIT_OK) return parseView(stdout);
  if (exitCode === EXIT_AUTH_REQUIRED) {
    return { ok: false, reason: "gh_unauthenticated" };
  }
  if (exitCode === EXIT_FAILED && stderr.includes(NOT_FOUND_MESSAGE)) {
    return { ok: false, reason: "not_found" };
  }
  return UNAVAILABLE;
}

/**
 * `gh repo view` で、GitHub のリポジトリの正式な名前を問い合わせる `GithubRepositoryLookup` を作る。
 *
 * 認証は `gh` に任せる。ログインの状態は、`gh auth status` を別に呼ばずに、終了コードで見分ける。
 * 例外は投げず、動かせないときと時間切れのときは `gh_unavailable` を返す。
 *
 * @param options `command` は実行する gh のパスか名前。`timeoutMs` は、問い合わせ全体を諦めるまでのミリ秒。
 *   どちらも `main.ts` が既定を渡し、テストは偽の gh と短い時間を渡す。
 * @returns 問い合わせの ports。
 */
export function createGhRepositoryLookup(options: {
  readonly command: string;
  readonly timeoutMs: number;
}): GithubRepositoryLookup {
  return {
    async lookup(reference) {
      const child = spawnGh(options.command, reference);
      if (child === undefined) return UNAVAILABLE;
      // 上限は、gh の終わりではなく、問い合わせ全体にかける。
      // gh の孫のプロセスが標準出力を持ったまま残ると、gh が終わっても読み終わらず、要求が返らなくなるため。
      // 時間が来たら、gh を孫のプロセスごと止め、出力を待たずに諦める。
      const { promise: deadline, resolve } =
        Promise.withResolvers<RepositoryLookupResult>();
      const timer = setTimeout(() => {
        killGroup(child);
        resolve(UNAVAILABLE);
      }, options.timeoutMs);
      try {
        return await Promise.race([readResult(child), deadline]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
