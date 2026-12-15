import { childEnv } from "@/server/infrastructure/process/child-env";

// mise がツールの版ごとに入れるフォルダ。`mise activate` は、サーバーを起動したフォルダの版を PATH の前に置く。
// 子に残すと、作業するリポジトリの `mise.toml` より、ファクトリー自身の版が先に見つかる。
// 外せば、mise の shims が、子の作業のフォルダの指定に従って版を選ぶ。
// ファクトリー自身が動かす git と gh には残す。作業のフォルダの外で動くので、shims では版が決まらないことがあるため。
const MISE_INSTALLS = "/mise/installs/";

function withoutMiseInstalls(path: string): string {
  return path
    .split(":")
    .filter((entry) => !entry.includes(MISE_INSTALLS))
    .join(":");
}

/**
 * エージェントと、setup と checks のコマンドに渡す環境変数を組み立てる。
 *
 * どちらも worktree の中で、作業するリポジトリのものを動かすので、同じ環境にする。
 * - `PATH` から、mise の `installs` のフォルダ(`/mise/installs/` を含む要素)を外す。ツールの版を、作業するリポジトリの指定に従わせるため
 * - `MISE_TRUSTED_CONFIG_PATHS` で、worktree の `mise.toml` を信頼させる。`[env]` があっても、mise が読めるようにするため
 *   - setup と checks で、そのリポジトリのコマンドをもう動かしているので、信頼の度合いは変わらない
 * - `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` で、道具のバックグラウンド実行(`run_in_background`)を止める。ヘッドレスでは、ターンの終わりが実行の終わりで、終わりの通知を待てないため
 *   - 動かしたままのコマンドは、実行の終わりの後も作業のフォルダに書き続け、片付けを妨げる
 * - `GH_CONFIG_DIR` は空のフォルダを指し、利用者の gh のログインを隠す
 * - `credential.helper` を空にして、push できないようにする
 * - `disableGitHooks` が真なら、`core.hooksPath` を `/dev/null` にして、リポジトリの git フック(lefthook など)をエージェントのコミットで動かさない
 *   - setup と checks には渡さない。setup が git のフックを入れるコマンド(`lefthook install` など)を動かすとき、`core.hooksPath` があると失敗しうるため
 *
 * @param options `env` はサーバーの環境(`process.env`)。許した変数だけを写す。
 *   `loginDir` は、ファクトリー専用のログインのフォルダ(`CLAUDE_CONFIG_DIR`)。
 *   `emptyGhConfig` は、`GH_CONFIG_DIR` に渡す空のフォルダ。
 *   `runsDir` は、実行の場所を置くフォルダ。worktree はこの下にできる。
 *   `disableGitHooks` は、git のフックを止めるか。エージェントは真、setup と checks は偽。
 * @returns 子に渡す環境変数のすべて。
 */
export function agentEnv(options: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly loginDir: string;
  readonly emptyGhConfig: string;
  readonly runsDir: string;
  readonly disableGitHooks: boolean;
}): Record<string, string> {
  const path = options.env["PATH"];
  return childEnv(options.env, {
    ...(path === undefined ? {} : { PATH: withoutMiseInstalls(path) }),
    CLAUDE_CONFIG_DIR: options.loginDir,
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
    GIT_TERMINAL_PROMPT: "0",
    GH_CONFIG_DIR: options.emptyGhConfig,
    GIT_CONFIG_COUNT: options.disableGitHooks ? "2" : "1",
    GIT_CONFIG_KEY_0: "credential.helper",
    GIT_CONFIG_VALUE_0: "",
    ...(options.disableGitHooks
      ? { GIT_CONFIG_KEY_1: "core.hooksPath", GIT_CONFIG_VALUE_1: "/dev/null" }
      : {}),
    MISE_TRUSTED_CONFIG_PATHS: options.runsDir,
  });
}
