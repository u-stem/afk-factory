import { join } from "node:path";

import type { AgentTelemetryTarget } from "@/server/application/ports/agent-runner";
import { SHELL_ENV_FILE } from "@/server/domain/extension";
import { childEnv } from "@/server/infrastructure/process/child-env";

// mise がツールの版ごとに入れるフォルダ。`mise activate` は、サーバーを起動したフォルダの版を PATH の前に置く。
// 子に残すと、作業するリポジトリの `mise.toml` より、ファクトリー自身の版が先に見つかる。
// 外せば、mise の shims が、子の作業のフォルダの指定に従って版を選ぶ。
// ファクトリー自身が動かす git と gh には残す。作業のフォルダの外で動くので、shims では版が決まらないことがあるため。
const MISE_INSTALLS = "/mise/installs/";

// バックグラウンド実行を止める(`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`)ので、長いコマンドは前面で終わらせるしかない。
// 既定の2分では、テスト全体のような長いコマンドが途中で打ち切られるため、既定を10分、頼める最大を30分にする。
// 実行全体の時間の上限(`timeLimitMinutes`)は、これとは別に実行を止める。
const BASH_DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const BASH_MAX_TIMEOUT_MS = 30 * 60 * 1000;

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
 *   - 終わりの通知を待つと書いて終えると、コミットのないまま実行が失敗する
 * - `BASH_DEFAULT_TIMEOUT_MS` と `BASH_MAX_TIMEOUT_MS` で、前面の Bash の時間を、既定10分、最大30分にする。長いコマンドは前面で終わらせるしかないため
 *   - 値は設定ではなく、固定である。実行全体は、時間の上限(`timeLimitMinutes`)が止める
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
    BASH_DEFAULT_TIMEOUT_MS: String(BASH_DEFAULT_TIMEOUT_MS),
    BASH_MAX_TIMEOUT_MS: String(BASH_MAX_TIMEOUT_MS),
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

/**
 * エージェント(claude)に、モデルを呼んだ記録を送らせる環境変数を作る。
 *
 * `agentEnv` には混ぜない。`agentEnv` は、setup と checks のコマンドにも渡すため。
 * claude の起動(`request.telemetry` が null でないとき)にだけ、`agentEnv` の上に足す。
 * - `CLAUDE_CODE_ENABLE_TELEMETRY` で、テレメトリを有効にする
 * - `OTEL_LOGS_EXPORTER` で、ログだけを OTLP で送らせる。メトリクスとトレースの出力は、指定しないので、送らない
 * - `OTEL_EXPORTER_OTLP_PROTOCOL` で、JSON(`http/json`)にする
 * - `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` に、ログの送り先の URL をそのまま渡す。claude は、パスを足さずに、この URL に送る
 * - `OTEL_EXPORTER_OTLP_HEADERS` で、送り先の接続の値(`Authorization: Bearer`)を渡す
 * プロンプトと道具の中身をログに足す変数(`OTEL_LOG_*`)は、渡さない。足さないことが、プロンプトを残さない決まりの根拠である。
 *
 * @param target ログの送り先と、その起動の接続の値。
 * @returns `agentEnv` に足す環境変数のすべて。
 */
export function agentTelemetryEnv(
  target: AgentTelemetryTarget,
): Record<string, string> {
  return {
    CLAUDE_CODE_ENABLE_TELEMETRY: "1",
    OTEL_LOGS_EXPORTER: "otlp",
    OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
    OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: target.endpoint,
    OTEL_EXPORTER_OTLP_HEADERS: `Authorization=Bearer ${target.token}`,
  };
}

// エージェントのシェル。どの Mac にもあるものを使い、利用者が入れた版に頼らない。
const AGENT_SHELL = "/bin/bash";

/**
 * エージェント(claude)の Bash の道具のシェルを、利用者の個人の設定から切り離す環境変数を作る。
 *
 * `agentEnv` には混ぜない。`agentEnv` は、setup と checks のコマンドにも渡すため。
 * claude の起動にだけ、`agentEnv` の上に足す。
 * - `CLAUDE_CODE_SHELL` で、シェルを `/bin/bash` にする。claude は、利用者の `~/.zshrc` の別名と関数を、コマンドに引き継ぐので、zsh のままでは、利用者の設定が入る
 * - `SHELL` も、同じシェルにする。`$SHELL` でコマンドを起こす道具が、利用者の zsh を起こさないようにするため
 * - `CLAUDE_ENV_FILE` で、コマンドの前に読み込むファイル(`SHELL_ENV_FILE`)を渡す。bash にしただけでは、標準入力を待つコマンドが止まるため
 *   - ファイルは、拡張のフォルダの中にあるので、書き換えは `findChange` が見つける
 * どちらかだけでは足りない。両方を渡して、初めて、利用者の設定の影響がなくなる。
 * 切り離せないのは、`~/.bashrc` である。あれば bash が読む。別名は、`SHELL_ENV_FILE` が消す。
 *
 * @param extensionDir 拡張を書いたフォルダ(`<runDir>/ext`)の絶対パス。
 * @returns `agentEnv` に足す環境変数のすべて。
 */
export function agentShellEnv(extensionDir: string): Record<string, string> {
  return {
    CLAUDE_CODE_SHELL: AGENT_SHELL,
    SHELL: AGENT_SHELL,
    CLAUDE_ENV_FILE: join(extensionDir, SHELL_ENV_FILE),
  };
}
