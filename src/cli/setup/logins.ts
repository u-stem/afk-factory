import { z } from "zod";

import { shellWord } from "@/cli/lib/shell";
import type { Locations } from "@/cli/service/definition";
import type { ServiceHost } from "@/cli/service/host";
import { findTool } from "@/cli/service/tools";
import type { Outcome } from "@/cli/setup/outcome";

// ログインの確かめを諦めるまでの時間(ミリ秒)。手元の設定を読むだけなので、ネットワークは待たない。
const TIMEOUT_MS = 10_000;

/**
 * `gh auth status` に付ける引数。
 * `src/server/infrastructure/gh/gh-outcome.ts` の `AUTH_STATUS_ARGS` の写しで、食い違いは `logins-server-parity.small.test.ts` が見つける。
 */
const GH_AUTH_STATUS_ARGS = [
  "auth",
  "status",
  "--hostname",
  "github.com",
  "--active",
] as const;

/**
 * 確かめの gh に、必ず渡す値。
 * `src/server/infrastructure/gh/gh-env.ts` の `GH_PINNED_ENV` の写しで、食い違いは `logins-server-parity.small.test.ts` が見つける。
 */
const GH_PINNED_ENV = {
  GH_HOST: "github.com",
  GH_PROMPT_DISABLED: "1",
  LC_ALL: "C",
  NO_COLOR: "1",
  CLICOLOR_FORCE: "0",
  GH_TELEMETRY: "false",
} as const;

// サービスが gh のログインを探すときに使う場所の変数。サービスの定義には、これらだけが写る。
const GH_LOCATION_VARIABLES = ["XDG_CONFIG_HOME", "GH_CONFIG_DIR"] as const;

// `claude auth status --json` の出力のうち、読むもの。
const AuthStatus = z.object({ loggedIn: z.boolean() });

const CLAUDE_URL = "https://docs.anthropic.com/en/docs/claude-code";

/**
 * ファクトリー専用のログインのフォルダを指して、claude にログインするコマンドの1行を作る。
 *
 * `src/server/infrastructure/agent/claude-login.ts` の `loginCommandLine` の写しで、食い違いは `logins-server-parity.small.test.ts` が見つける。
 *
 * @param loginDir ファクトリー専用のログインのフォルダ(`CLAUDE_CONFIG_DIR`)。
 */
export function claudeLoginCommand(loginDir: string): string {
  return `CLAUDE_CONFIG_DIR=${shellWord(loginDir)} claude auth login`;
}

// gh を、サービスが動かすときと同じ環境で動かす。
// サービスの定義には、トークンが写らない。確かめも、シェルのトークンを渡さず、`gh auth login` のログインを確かめる。
function ghEnv(host: ServiceHost, path: string): Record<string, string> {
  const env: Record<string, string> = { PATH: path, HOME: host.home };
  for (const name of GH_LOCATION_VARIABLES) {
    const value = host.env[name];
    if (value !== undefined && value !== "") env[name] = value;
  }
  return { ...env, ...GH_PINNED_ENV };
}

async function checkGh(host: ServiceHost, path: string): Promise<Outcome> {
  const gh = await findTool("gh", path, host.files.isExecutable);
  if (gh === undefined) {
    return {
      state: "needs",
      text: "gh が PATH に見つかりません。",
      next: [
        "mise install で入ります。mise の shims か activate で、PATH に通してください。",
      ],
    };
  }
  const result = await host.runTool([gh, ...GH_AUTH_STATUS_ARGS], {
    env: ghEnv(host, path),
    timeoutMs: TIMEOUT_MS,
  });
  if (result === undefined) {
    return {
      state: "needs",
      text: "gh のログインを確かめられませんでした。",
      next: ["gh auth status を手で実行して、確かめてください。"],
    };
  }
  if (result.code === 0) {
    return { state: "ok", text: "gh（github.com）に、ログインしています。" };
  }
  return {
    state: "needs",
    text: "gh（github.com）に、ログインしていません。",
    next: ["gh auth login"],
  };
}

// フォルダがなければ、ログインはない。なければ作ってしまう claude を、動かさない。
async function claudeLoggedIn(
  host: ServiceHost,
  claude: string,
  path: string,
  loginDir: string,
): Promise<boolean | undefined> {
  if (!(await host.files.isDirectory(loginDir))) return false;
  const result = await host.runTool([claude, "auth", "status", "--json"], {
    env: { PATH: path, HOME: host.home, CLAUDE_CONFIG_DIR: loginDir },
    timeoutMs: TIMEOUT_MS,
  });
  if (result === undefined) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    return false;
  }
  const parsed = AuthStatus.safeParse(json);
  return parsed.success && parsed.data.loggedIn;
}

async function checkClaude(
  host: ServiceHost,
  path: string,
  loginDir: string,
): Promise<Outcome> {
  const claude = await findTool("claude", path, host.files.isExecutable);
  if (claude === undefined) {
    return {
      state: "needs",
      text: "claude が PATH に見つかりません。",
      next: [`Claude Code を入れて、PATH に通してください（${CLAUDE_URL}）。`],
    };
  }
  const loggedIn = await claudeLoggedIn(host, claude, path, loginDir);
  if (loggedIn === undefined) {
    return {
      state: "needs",
      text: "claude のログインを確かめられませんでした。",
      next: [`claude auth status を手で実行して、確かめてください。`],
    };
  }
  if (loggedIn) {
    return {
      state: "ok",
      text: "claude（ファクトリー専用）に、ログインしています。",
    };
  }
  return {
    state: "needs",
    text: "claude（ファクトリー専用）に、ログインしていません。",
    next: [claudeLoginCommand(loginDir)],
  };
}

/**
 * `gh` と `claude` が使えて、ログインしているかを確かめる。何も書かない。
 *
 * ログインの確かめは、サーバーと同じ問い合わせ(`gh auth status`、`claude auth status --json`)を、サービスと同じ環境で動かす。
 * `claude` は、ファクトリー専用のログインのフォルダを使う。トークンは、読まず、出さない。
 * ログインしていなくても、止めない。次の手を示すだけである。
 *
 * @param host 環境。
 * @param locations サーバーが使う場所。ログインのフォルダを持つ。
 * @returns `gh`、`claude` の順の結果。
 */
export async function checkLogins(
  host: ServiceHost,
  locations: Locations,
): Promise<Outcome[]> {
  const path = host.env["PATH"] ?? "";
  return [
    await checkGh(host, path),
    await checkClaude(host, path, locations.login),
  ];
}
