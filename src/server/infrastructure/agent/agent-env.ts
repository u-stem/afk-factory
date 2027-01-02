import { join } from "node:path";

import type { AgentTelemetryTarget } from "@/server/application/ports/agent-runner";
import { SHELL_ENV_FILE } from "@/server/domain/extension";
import { CODEX_MCP_TOKEN_ENV } from "@/server/infrastructure/agent/codex-config";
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

// 絶対パスでない要素(`.` や `bin`)も外す。作業のフォルダから解決され、PR が置いた同じ名前のコマンドを、囲いの外で動かしうるため。
function agentPath(path: string): string {
  return path
    .split(":")
    .filter((entry) => entry.startsWith("/") && !entry.includes(MISE_INSTALLS))
    .join(":");
}

/**
 * エージェントと、setup と checks と mutation と recording と点検のコマンドに渡す環境変数を組み立てる。
 *
 * どれも worktree の中で、作業するリポジトリのものを動かすので、同じ環境にする。
 * - `PATH` から、絶対パスでない要素と、mise の `installs` のフォルダ(`/mise/installs/` を含む要素)を外す。ツールの版を、作業するリポジトリの指定に従わせるため
 * - `readsMiseConfig` が真なら、`MISE_TRUSTED_CONFIG_PATHS` で、worktree の `mise.toml` を信頼させる。`[env]` があっても、mise が読めるようにするため
 *   - setup と checks で、そのリポジトリのコマンドをもう動かしているので、信頼の度合いは変わらない
 * - `readsMiseConfig` が偽なら、`MISE_IGNORED_CONFIG_PATHS` で、worktree の mise の設定を読ませない
 *   - 信頼された `mise.toml` は、mise の shim を1つ動かすだけで、そこに書かれたコマンドを動かすため
 *   - コマンドを動かさない起動は、ほかの人の PR を読むことがある。そのリポジトリの道具の版も、要らない
 *   - コマンドを囲いの中で動かす起動も、偽にする。囲いの外で動く claude 自身に、囲いの中から書き換えられる設定を読ませないため
 *   - 信頼を渡さないだけにしない。`[env]` のある `mise.toml` で shim が失敗し、claude を shim で入れた人は、起動できないため
 * - `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` で、道具のバックグラウンド実行(`run_in_background`)を止める。ヘッドレスでは、ターンの終わりが実行の終わりで、終わりの通知を待てないため
 *   - 終わりの通知を待つと書いて終えると、コミットのないまま実行が失敗する
 * - `CLAUDE_CODE_DISABLE_FILE_MENTIONS` で、頼む文の中の `@パス` を、ファイルの中身に展開させない。頼む文は、Issue の本文など、ほかの人の文を含むため
 *   - 展開は、道具の呼び出しではない。道具を渡さない起動でも起き、道具の呼び出しを確かめるフックも通らない
 *   - 添付をすべて止める `CLAUDE_CODE_DISABLE_ATTACHMENTS` は使わない。skill の一覧まで、エージェントに届かなくなるため
 * - `BASH_DEFAULT_TIMEOUT_MS` と `BASH_MAX_TIMEOUT_MS` で、前面の Bash の時間を、既定10分、最大30分にする。長いコマンドは前面で終わらせるしかないため
 *   - 値は設定ではなく、固定である。実行全体は、時間の上限(`timeLimitMinutes`)が止める
 * - `TURBO_CACHE_DIR` で、turbo のキャッシュを、作業のフォルダの中に置かせる。turbo は、git の worktree では、本体(作業ごとの複製)の隣に置くため
 *   - 複製の隣には、囲いの中から書けないので、turbo が失敗する
 *   - 値は、turbo が既定で使う場所と同じである。`.gitignore` に入れる決まりの場所なので、差分に混ざらない
 * - `GH_CONFIG_DIR` は空のフォルダを指し、利用者の gh のログインを隠す
 * - `credential.helper` を空にして、push できないようにする
 * - `disableGitHooks` が真なら、`core.hooksPath` を `/dev/null` にして、リポジトリの git フック(lefthook など)をエージェントのコミットで動かさない
 *   - setup と checks と mutation と recording と点検には渡さない。setup が git のフックを入れるコマンド(`lefthook install` など)を動かすとき、`core.hooksPath` があると失敗しうるため
 * - `disableGitHooks` が真なら、`gc.auto` を `0`、`maintenance.auto` を `false` にして、エージェントのコミットが、複製の gc や保守を起こさないようにする
 *   - エージェントのコミットが gc を起こすと、同じ作業ごとの複製で動く、ほかの git と重なりうるため
 *   - ファクトリー自身の git には、同じ設定を渡している(`FACTORY_GIT_CONFIG`)
 *
 * @param options `env` はサーバーの環境(`process.env`)。許した変数だけを写す。
 *   `loginDir` は、ファクトリー専用のログインのフォルダ(`CLAUDE_CONFIG_DIR`)。
 *   `emptyGhConfig` は、`GH_CONFIG_DIR` に渡す空のフォルダ。
 *   `runsDir` は、実行の場所を置くフォルダ。worktree はこの下にできる。
 *   `disableGitHooks` は、git のフックに加えて、自動の gc と保守も止めるか。エージェントは真、setup と checks と mutation と recording と点検は偽。
 *   2つを1つの値で切り替えるのは、残るコミットを作るのが、エージェントだけだから。setup と checks は、コミットしない前提なので、止める必要がない。
 *   mutation と recording と点検はコミットしうるが、残したコミットと変更は、流した後に消すので、フックは止めない。gc と保守は、複製の設定でも止めている(`CLONE_MAINTENANCE_CONFIG`)。
 *   `readsMiseConfig` は、worktree の mise の設定を使わせるか。作業の起動と、setup と checks と mutation と recording と点検は真。
 *   読むだけの起動と、道具のない起動と、コマンドを囲いの中で動かす起動は偽。
 * @returns 子に渡す環境変数のすべて。
 */
export function agentEnv(options: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly loginDir: string;
  readonly emptyGhConfig: string;
  readonly runsDir: string;
  readonly disableGitHooks: boolean;
  readonly readsMiseConfig: boolean;
}): Record<string, string> {
  const path = options.env["PATH"];
  return childEnv(options.env, {
    ...(path === undefined ? {} : { PATH: agentPath(path) }),
    CLAUDE_CONFIG_DIR: options.loginDir,
    GH_CONFIG_DIR: options.emptyGhConfig,
    ...placeIndependentEnv(options),
  });
}

/**
 * codex に渡す環境変数を組み立てる。
 *
 * コマンドには、codex がシェルに要るものだけを渡す(`codexConfigText`)ので、ここの値の多くは届かない。作業の起動のコマンドに要るものは、`codexCommandEnv` が別に渡す。
 *
 * @param options `env`、`emptyGhConfig`、`runsDir` は `agentEnv` と同じ。
 *   `loginDir` は、ファクトリー専用の codex のログインのフォルダ(`CODEX_HOME`)。
 *   `mcpToken` は、MCP サーバーの接続の値。つながないなら null。
 * @returns codex に渡す環境変数のすべて。
 */
export function codexEnv(options: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly loginDir: string;
  readonly emptyGhConfig: string;
  readonly runsDir: string;
  readonly mcpToken: string | null;
}): Record<string, string> {
  const path = options.env["PATH"];
  return childEnv(options.env, {
    ...(path === undefined ? {} : { PATH: agentPath(path) }),
    CODEX_HOME: options.loginDir,
    GH_CONFIG_DIR: options.emptyGhConfig,
    GIT_TERMINAL_PROMPT: "0",
    MISE_IGNORED_CONFIG_PATHS: options.runsDir,
    SHELL: AGENT_SHELL,
    ...(options.mcpToken === null
      ? {}
      : { [CODEX_MCP_TOKEN_ENV]: options.mcpToken }),
  });
}

/**
 * VM の中で動かすコマンドとエージェントに渡す環境変数を組み立てる。
 *
 * `agentEnv` のうち、この Mac の場所を指すもの(`PATH`、ログインのフォルダ、gh の設定のフォルダ)を除いたものである。
 * Claude のログインは、`sbx` が Mac の側で付ける。gh のログインは、VM の中にない。
 * `GH_TOKEN` は、`sbx` が偽の値を入れるので、空で上書きする。gh が、偽の値で GitHub に尋ねるのを防ぐためである。
 *
 * @param options `agentEnv` と同じ。
 * @returns VM の環境に足す環境変数のすべて。
 */
export function sandboxedAgentEnv(options: {
  readonly runsDir: string;
  readonly disableGitHooks: boolean;
  readonly readsMiseConfig: boolean;
}): Record<string, string> {
  return { ...placeIndependentEnv(options), GH_TOKEN: "" };
}

// エージェントの種類によらず、コマンドに渡すもの。1つずつの理由は、`agentEnv` にある。
function commandEnv(disableGitHooks: boolean): Record<string, string> {
  return {
    GIT_TERMINAL_PROMPT: "0",
    TURBO_CACHE_DIR: ".turbo/cache",
    GIT_CONFIG_COUNT: disableGitHooks ? "4" : "1",
    GIT_CONFIG_KEY_0: "credential.helper",
    GIT_CONFIG_VALUE_0: "",
    ...(disableGitHooks
      ? {
          GIT_CONFIG_KEY_1: "core.hooksPath",
          GIT_CONFIG_VALUE_1: "/dev/null",
          GIT_CONFIG_KEY_2: "gc.auto",
          GIT_CONFIG_VALUE_2: "0",
          GIT_CONFIG_KEY_3: "maintenance.auto",
          GIT_CONFIG_VALUE_3: "false",
        }
      : {}),
  };
}

/**
 * 作業の起動で、codex が動かすコマンドに渡す環境変数。
 *
 * claude と違い、codex 自身の環境変数は、コマンドに渡らない(`codexConfigText`)。要るものは、ここで全部渡す。
 *
 * @param options `emptyGhConfig` と `runsDir` は、`agentEnv` と同じ。
 */
export function codexCommandEnv(options: {
  readonly emptyGhConfig: string;
  readonly runsDir: string;
}): Record<string, string> {
  return {
    ...commandEnv(true),
    GH_CONFIG_DIR: options.emptyGhConfig,
    MISE_TRUSTED_CONFIG_PATHS: options.runsDir,
  };
}

// 動かす場所によらず、同じ値を渡すもの。1つずつの理由は、`agentEnv` にある。
function placeIndependentEnv(options: {
  readonly runsDir: string;
  readonly disableGitHooks: boolean;
  readonly readsMiseConfig: boolean;
}): Record<string, string> {
  return {
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
    CLAUDE_CODE_DISABLE_FILE_MENTIONS: "1",
    BASH_DEFAULT_TIMEOUT_MS: String(BASH_DEFAULT_TIMEOUT_MS),
    BASH_MAX_TIMEOUT_MS: String(BASH_MAX_TIMEOUT_MS),
    ...commandEnv(options.disableGitHooks),
    [options.readsMiseConfig
      ? "MISE_TRUSTED_CONFIG_PATHS"
      : "MISE_IGNORED_CONFIG_PATHS"]: options.runsDir,
  };
}

/**
 * claude が囲いの中で動かすコマンドにだけ、作業のフォルダの mise の設定を使わせる環境変数を作る。
 *
 * 囲いの外で動く claude 自身には、使わせない(`agentEnv` の `readsMiseConfig` を偽にする)。
 * `mise.toml` は囲いの中から書き換えられ、mise の shim を1つ動かすだけで、そこに書かれたコマンドが動くため。
 *
 * @param runsDir 実行の場所を置くフォルダ。
 * @returns 囲いの中で足す環境変数。null は、消す変数。
 */
export function confinedShellEnv(
  runsDir: string,
): Record<string, string | null> {
  return {
    MISE_IGNORED_CONFIG_PATHS: null,
    MISE_TRUSTED_CONFIG_PATHS: runsDir,
  };
}

/**
 * エージェント(claude)に、モデルを呼んだ記録を送らせる環境変数を作る。
 *
 * `agentEnv` には混ぜない。`agentEnv` は、setup と checks と mutation と recording と点検のコマンドにも渡すため。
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

/**
 * エージェント(claude)に、キャッシュを5分だけ保存させる環境変数。
 *
 * claude は、契約のログインで動くと、1時間の保存を選ぶ。書き込みの料金は、5分なら入力の1.25倍、1時間なら2倍である。
 * 1つのセッションの呼び出しは、ほとんどが数秒おきに続き、読むたびに保存が延びるので、5分で足りる。
 * 5分を超えて間が空くと、続きの最初の呼び出しで、会話を書き直す。
 * `agentEnv` には混ぜない。`agentEnv` は、setup と checks と mutation と recording と点検のコマンドにも渡すため。
 */
export const AGENT_CACHE_ENV: Readonly<Record<string, string>> = {
  FORCE_PROMPT_CACHING_5M: "1",
};

/**
 * エージェント(claude)に、利用状況とエラーの報告を Anthropic へ送らせない環境変数。
 *
 * 利用者が自分の設定で止めていても、エージェントは利用者の設定を読まないので、ここで渡す。
 * まとめて止める `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` は、版の自動の更新まで止めるので、使わない。
 * ファクトリーに送らせる記録(`agentTelemetryEnv`)は、これを渡しても届く。
 * `agentEnv` には混ぜない。`agentEnv` は、setup と checks と mutation と recording と点検のコマンドにも渡すため。
 */
export const AGENT_REPORTS_OFF_ENV: Readonly<Record<string, string>> = {
  DISABLE_TELEMETRY: "1",
  DISABLE_ERROR_REPORTING: "1",
};

// エージェントのシェル。どの Mac にもあるものを使い、利用者が入れた版に頼らない。
// macOS の `/bin/bash` は 3.2 で、claude が古すぎるとみなし、込み入ったコマンドの実行を断るので、使わない。
const AGENT_SHELL = "/bin/zsh";

/**
 * エージェント(claude)の Bash の道具のシェルを、利用者の個人の設定から切り離す環境変数を作る。
 *
 * `agentEnv` には混ぜない。`agentEnv` は、setup と checks と mutation と recording と点検のコマンドにも渡すため。
 * claude の起動にだけ、`agentEnv` の上に足す。
 * - `CLAUDE_CODE_SHELL` と `SHELL` で、シェルを `/bin/zsh` にする。利用者がどのシェルを使っていても、同じ動きにするため
 * - `CLAUDE_ENV_FILE` で、コマンドの前に読み込むファイル(`SHELL_ENV_FILE`)を渡す。claude が引き継いだ利用者の設定を打ち消し、標準入力を閉じる
 *   - ファイルは、拡張のフォルダの中にあるので、書き換えは `findChange` が見つける
 * claude が利用者の `~/.zshrc` を読むことは、止められない。打ち消すのは、`SHELL_ENV_FILE` が消すものだけである。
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
