import { isAbsolute, join } from "node:path";

import { z } from "zod";

import { shellWord } from "@/cli/lib/shell";
import type { Locations } from "@/cli/service/definition";
import type { ServiceHost } from "@/cli/service/host";
import { findTool } from "@/cli/service/tools";
import type { NextLine, Outcome } from "@/cli/setup/outcome";

// ログインの確かめを諦めるまでの時間(ミリ秒)。`gh auth status` は、GitHub に問い合わせるので、ネットワークを待つ。
const TIMEOUT_MS = 10_000;

/**
 * `gh auth status` に付ける引数。
 * 先頭の5つは、`src/server/infrastructure/gh/gh-outcome.ts` の `AUTH_STATUS_ARGS` の写しで、食い違いは `logins-server-parity.small.test.ts` が見つける。
 * `--json hosts` は、結果を状態で読むために足す。終了コードでは、ログインしていないことと、確かめられなかったことを、見分けられない。
 */
const GH_AUTH_STATUS_ARGS = [
  "auth",
  "status",
  "--hostname",
  "github.com",
  "--active",
  "--json",
  "hosts",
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

// `gh auth status --json hosts` の出力のうち、読むもの。ホストごとの、アカウントの状態の一覧である。
// 状態は、通信に成功すれば `success`。通信できないときも、トークンが断られたときも、`error` になる。
const GhHosts = z.object({
  hosts: z.record(z.string(), z.array(z.object({ state: z.string() }))),
});

// `claude` がログインを持つなら置くファイル。フォルダだけがあっても、ログインではない。
const CLAUDE_LOGIN_FILE = ".claude.json";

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

// gh を、サービスの定義にある環境で動かす。サービスが gh のログインを探す場所は、定義が決めるため。
// 定義には、トークンが写らない。確かめも、シェルのトークンを渡さず、`gh auth login` のログインを確かめる。
function ghEnv(
  host: ServiceHost,
  environment: Environment,
  path: string,
): Record<string, string> {
  const env: Record<string, string> = { PATH: path, HOME: host.home };
  for (const name of GH_LOCATION_VARIABLES) {
    const value = environment[name];
    // gh は、一時のフォルダで動く。相対パスは、サービスの定義でも写さないので、渡さない。
    if (value !== undefined && isAbsolute(value)) env[name] = value;
  }
  return { ...env, ...GH_PINNED_ENV };
}

const MISSING_PATH_NOTE =
  "調べた PATH は、入っているサービスの定義のものです。";

// 項目の名前。
const GH_LABEL = "GitHub";
const CLAUDE_LABEL = "Claude";

// ログインが、ファクトリー専用のものであることを、結果に添える。
const CLAUDE_SUB = "ファクトリー専用";

function missingTool(
  label: string,
  name: string,
  next: readonly NextLine[],
  fromService: boolean,
): Outcome {
  return {
    state: "needs",
    label,
    text: `${name} が PATH に見つかりません`,
    next: fromService ? [MISSING_PATH_NOTE, ...next] : next,
  };
}

// gh の答えを、ログインの有無と、確かめられなかったことに分ける。
function ghState(stdout: string): "in" | "out" | "unverified" {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    return "unverified";
  }
  const parsed = GhHosts.safeParse(json);
  if (!parsed.success) return "unverified";
  const accounts = parsed.data.hosts["github.com"] ?? [];
  if (accounts.length === 0) return "out";
  return accounts.some((account) => account.state === "success")
    ? "in"
    : "unverified";
}

async function ghOutcome(
  host: ServiceHost,
  environment: Environment,
  path: string,
  fromService: boolean,
): Promise<Outcome> {
  const gh = await findTool("gh", path, host.files.isExecutable);
  if (gh === undefined) {
    return missingTool(
      GH_LABEL,
      "gh",
      [
        "このリポジトリの道具（gh、Bun）は、次を実行すると、その実行の PATH に足されます。",
        { command: shellWord(join(host.root, "setup")) },
        "mise の shims か activate で、PATH に通すこともできます。",
      ],
      fromService,
    );
  }
  const result = await host.runTool([gh, ...GH_AUTH_STATUS_ARGS], {
    env: ghEnv(host, environment, path),
    timeoutMs: TIMEOUT_MS,
  });
  const state = result === undefined ? "unverified" : ghState(result.stdout);
  if (state === "in") {
    return {
      state: "ok",
      label: GH_LABEL,
      text: "ログインしています",
      sub: "github.com",
    };
  }
  if (state === "out") {
    return {
      state: "needs",
      label: GH_LABEL,
      text: "ログインしていません",
      sub: "github.com",
      next: [{ command: "gh auth login" }],
    };
  }
  // 通信できないときと、時間内に終わらなかったときは、ログインの有無が分からない。ログインを促さない。
  return {
    state: "needs",
    label: GH_LABEL,
    text: "ログインを確かめられませんでした",
    next: [
      "gh auth status は、GitHub に問い合わせます。ネットワークにつながっているかを、確かめてください。",
      "つながっていても続くときは、次を手で実行して、確かめてください。",
      { command: "gh auth status" },
    ],
  };
}

// claude に、このシェルから写す変数。サーバーが子のプロセスに写すもの(`childEnv`)のうち、`PATH` と `HOME` を除いたもの。
// 食い違いは `logins-server-parity.small.test.ts` が見つける。
const CLAUDE_SHELL_VARIABLES = ["USER", "LANG", "TMPDIR", "SHELL"] as const;

// claude を、サーバーが動かすときと同じ名前の変数で動かす。
// claude は、ログインをキーチェーンから読むのに、利用者の名前(`USER`)を使う。
// 渡さないと、ログインしていても、していないと答える(本物の claude で確かめた)。
// これらは、launchd がサービスに渡すもので、定義には写っていない。このシェルのものを渡す。空の値は、渡さない。
function claudeEnv(
  host: ServiceHost,
  path: string,
  loginDir: string,
): Record<string, string> {
  const env: Record<string, string> = { PATH: path, HOME: host.home };
  for (const name of CLAUDE_SHELL_VARIABLES) {
    const value = host.env[name];
    if (value !== undefined && value !== "") env[name] = value;
  }
  return { ...env, CLAUDE_CONFIG_DIR: loginDir };
}

// ログインのファイルがなければ、ログインはない。フォルダだけがあるときに claude を動かすと、claude が設定のファイルを作ってしまう。
async function claudeLoggedIn(
  host: ServiceHost,
  claude: string,
  path: string,
  loginDir: string,
): Promise<boolean | undefined> {
  if (!(await host.files.isFile(join(loginDir, CLAUDE_LOGIN_FILE)))) {
    return false;
  }
  const result = await host.runTool([claude, "auth", "status", "--json"], {
    env: claudeEnv(host, path, loginDir),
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

async function claudeOutcome(
  host: ServiceHost,
  path: string,
  loginDir: string,
  fromService: boolean,
): Promise<Outcome> {
  const claude = await findTool("claude", path, host.files.isExecutable);
  if (claude === undefined) {
    return missingTool(
      CLAUDE_LABEL,
      "claude",
      [`Claude Code を入れて、PATH に通してください（${CLAUDE_URL}）。`],
      fromService,
    );
  }
  const loggedIn = await claudeLoggedIn(host, claude, path, loginDir);
  if (loggedIn === undefined) {
    return {
      state: "needs",
      label: CLAUDE_LABEL,
      text: "ログインを確かめられませんでした",
      sub: CLAUDE_SUB,
      next: [
        "次を手で実行して、確かめてください。",
        { command: "claude auth status" },
      ],
    };
  }
  if (loggedIn) {
    return {
      state: "ok",
      label: CLAUDE_LABEL,
      text: "ログインしています",
      sub: CLAUDE_SUB,
    };
  }
  return {
    state: "needs",
    label: CLAUDE_LABEL,
    text: "ログインしていません",
    sub: CLAUDE_SUB,
    next: [{ command: claudeLoginCommand(loginDir) }],
  };
}

/** サービスの環境変数。入っているサービスの定義のものか、これから入れる定義のもの。 */
export type Environment = Readonly<Record<string, string | undefined>>;

/**
 * `gh` が使えて、ログインしているかを確かめる。何も書かない。
 *
 * 道具を探す PATH と、`gh` のログインの場所は、サービスの環境変数のものを使う。
 * 入っているサービスがあれば、その定義の環境変数である。なければ、これから入れる定義のものである。
 * このシェルの環境で確かめると、サービスが見るものと食い違うことがあるためである。
 * ログインの確かめは、サーバーと同じ問い合わせ(`gh auth status`)である。
 * `gh` は、GitHub に問い合わせるので、通信できないときは、ログインの有無が分からない。そのときは、ログインを促さない。
 * トークンは、読まず、出さない。
 * ログインしていなくても、止めない。次の手を示すだけである。
 *
 * @param host 環境。
 * @param environment サービスの環境変数。
 * @param fromService `environment` が、入っているサービスの定義のものか。
 */
export async function checkGhLogin(
  host: ServiceHost,
  environment: Environment,
  fromService: boolean,
): Promise<Outcome> {
  return await ghOutcome(
    host,
    environment,
    environment["PATH"] ?? "",
    fromService,
  );
}

/**
 * `claude` が使えて、ログインしているかを確かめる。何も書かない。
 *
 * 道具を探す PATH は、`checkGhLogin` と同じく、サービスの環境変数のものを使う。
 * ログインの確かめは、サーバーと同じ問い合わせ(`claude auth status --json`)である。
 * `claude` は、ファクトリー専用のログインのフォルダを使う。ログインのファイルがなければ、動かさない。
 * `claude` には、利用者の名前(`USER`)などを、このシェルから渡す。サービスの定義には、写っていないためである。
 * 別の利用者のシェル(`sudo` など)から動かすと、サービスが見るものと食い違う。
 *
 * @param host 環境。
 * @param locations サーバーが使う場所。ログインのフォルダを持つ。
 * @param environment サービスの環境変数。
 * @param fromService `environment` が、入っているサービスの定義のものか。
 */
export async function checkClaudeLogin(
  host: ServiceHost,
  locations: Locations,
  environment: Environment,
  fromService: boolean,
): Promise<Outcome> {
  return await claudeOutcome(
    host,
    environment["PATH"] ?? "",
    locations.login,
    fromService,
  );
}
