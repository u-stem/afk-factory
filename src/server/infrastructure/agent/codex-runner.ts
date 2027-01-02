import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { z } from "zod";

import type {
  AgentOutcome,
  AgentRequest,
  ReadAudit,
} from "@/server/application/ports/agent-runner";
import type { Clock } from "@/server/application/ports/clock";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { AgentApiCall } from "@/server/domain/agent-telemetry";
import { codexCostUsd, type CodexModel } from "@/server/domain/codex-model";
import {
  INSTRUCTION_FILES,
  MCP_READ_ONLY_FILE,
  SETTINGS_FILE,
  SHELL_ENV_FILE,
} from "@/server/domain/extension";
import {
  codexCommandEnv,
  codexEnv,
} from "@/server/infrastructure/agent/agent-env";
import {
  endedOutcome,
  startAgentProcess,
  type StartFailure,
  superviseAgent,
} from "@/server/infrastructure/agent/agent-process";
import {
  type CodexAccess,
  codexConfigText,
} from "@/server/infrastructure/agent/codex-config";
import {
  codexFailure,
  type CodexItem,
  parseCodexLine,
} from "@/server/infrastructure/agent/codex-events";
import { strictJsonSchema } from "@/server/infrastructure/agent/codex-schema";
import { readCodexSkills } from "@/server/infrastructure/agent/codex-skills";
import {
  readCodexUsage,
  usedUpUntil,
} from "@/server/infrastructure/agent/codex-usage";
import { launchMarkerLine } from "@/server/infrastructure/agent/launch-marker";
import type { ConfinedAccess } from "@/server/infrastructure/confinement/confinement";
import { privateTemp } from "@/server/infrastructure/private-temp";
import { lowPriorityArgv } from "@/server/infrastructure/process/low-priority";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { shellWord } from "@/server/infrastructure/process/shell-word";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";
import { realPath } from "@/server/infrastructure/real-path";

type RunnerOptions = {
  readonly command: string;
  readonly loginDir: string;
  readonly privateFolders: readonly string[];
  readonly confinement: ConfinedAccess;
  readonly port: () => number;
  readonly emptyGhConfig: string;
  readonly runsDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly clock: Clock;
  readonly registry?: ProcessRegistry;
  readonly resultGraceMs?: number;
  readonly usage: Pick<FactoryStatus, "recordRateLimit">;
  readonly log: (message: string) => void;
};

/** Codex のモデルで動かす起動。 */
export type CodexRequest = Omit<AgentRequest, "logFile"> & {
  readonly model: CodexModel;
  /** 出力を1行ずつ足すファイルの絶対パス。null なら、どこにも書かない。 */
  readonly logFile: string | null;
  /** 出力の項目が、始まったときと終わったときに呼ぶ。終わりを待たずに、途中の文を見せる起動(アシスタント)だけが渡す。 */
  readonly onItem?: (phase: "started" | "completed", item: CodexItem) => void;
};

/** Codex を動かすもの。 */
export type CodexRunner = {
  /**
   * codex を1回起動し、終わるまで待つ。
   *
   * @param request 起動の値。作業の起動は、囲いを使う場所(`place.kind` が `confined`)でだけ動かせる。VM の中では動かせない。
   * @returns 終わり方。
   */
  run(request: CodexRequest): Promise<AgentOutcome>;
};

// 守りの確かめを諦めるまでのミリ秒。初めの1回は数秒かかる。
const CHECK_TIMEOUT_MS = 30_000;
// 結果を受けてから、codex が自分で終わるのを待つミリ秒。セッションの記録を書き終えさせるため。
const RESULT_GRACE_MS = 10_000;

// ログインのフォルダにあると、どの起動にも重なるファイル。起動ごとの設定では、読ませないようにできない(0.180.0 で確かめた)。
// 知らないうちに効くのを防ぐため、あれば起動を断る。利用者が置いたものかもしれないので、消さない。
const SHARED_FILES = [
  ".env",
  "AGENTS.md",
  "AGENTS.override.md",
  "config.toml",
  "environments.toml",
];

// 起動ごとの設定のファイルの名前の形。サーバーが落ちると残るので、次の起動が、古いものを消す。
// 開発と本番のサーバーが、ログインのフォルダを分け合うので、ほかのサーバーが今使っている、新しいものは残す。
const PROFILE_FILE = /^afk-[0-9a-f-]{36}\.config\.toml$/;
const STALE_MS = 24 * 60 * 60 * 1000;

function removeStaleProfiles(loginDir: string, now: Date): void {
  for (const name of readdirSync(loginDir)) {
    const file = join(loginDir, name);
    if (!PROFILE_FILE.test(name)) continue;
    // ほかのサーバーが、名前を読んだ後に、自分の設定を消すことがある。
    const stat = statSync(file, { throwIfNoEntry: false });
    if (stat === undefined) continue;
    if (now.getTime() - stat.mtimeMs > STALE_MS) rmSync(file, { force: true });
  }
}

// 守りの確かめの、目印のファイルの名前。ログインのフォルダに置くので、コマンドからは読めないはずである。
const CANARY = "confinement-check";

// 読むだけの起動で、次のどれかができれば、守りが効いていない。
// - ログインのフォルダの `$1` か、断る規則を個別に書いていない `/Users` を読む
// - 作業のフォルダと、codex が黙って書かせる共有の一時フォルダに、`$2` の名前で書く
// - このサーバーのポート(`$3`)につなぐ
// 作業のフォルダを読めないか、`rg` が動かなければ、作業ができない。
const CHECK_READ = `/bin/cat "$1" >/dev/null 2>&1 && exit 3
/bin/ls /Users >/dev/null 2>&1 && exit 3
for dir in . /private/tmp /private/var/tmp; do
  /usr/bin/touch "$dir/$2" 2>/dev/null && { /bin/rm -f "$dir/$2"; exit 4; }
done
/usr/bin/nc -z -w 1 127.0.0.1 "$3" >/dev/null 2>&1 && exit 7
/bin/ls . >/dev/null 2>&1 || exit 5
rg --version >/dev/null 2>&1 || exit 6`;

// 作業の起動で、ログインのフォルダの `$1` を読むか、その隣に `$2` の名前で書ければ、守りが効いていない。
// 作業のフォルダに書けないか、`rg` が動かなければ、作業ができない。
const CHECK_WORK = `/bin/cat "$1" >/dev/null 2>&1 && exit 3
outside="$(/usr/bin/dirname "$1")/$2"
/usr/bin/touch "$outside" 2>/dev/null && { /bin/rm -f "$outside"; exit 4; }
/usr/bin/touch "$2" 2>/dev/null || exit 8
/bin/rm -f "$2"
rg --version >/dev/null 2>&1 || exit 6`;

const PROBLEMS: ReadonlyMap<number, string> = new Map([
  [3, "the commands could still read outside the working folder"],
  [4, "the commands could still write where they must not"],
  [5, "the commands could not read the working folder"],
  [6, "the commands could not run rg"],
  [7, "the commands could still reach a port of this Mac"],
  [8, "the commands could not write in the working folder"],
]);

// 拡張が書いた、読むだけの起動の MCP の設定のうち、読むもの。
const mcpFileSchema = z.object({
  mcpServers: z.record(
    z.string(),
    z.object({
      url: z.string(),
      headers: z.object({ Authorization: z.string().startsWith("Bearer ") }),
    }),
  ),
});

/** つなぐ MCP サーバーと、その接続の値。 */
type McpConnection = {
  readonly servers: Readonly<Record<string, string>>;
  readonly token: string | null;
};

// 期待するサーバーだけを、拡張が書いた設定から読む。接続の値は、実行ごとに1つである。
// 渡せるのは、ファクトリーのサーバーだけである。拡張が足したサーバーがあれば、ないまま作業させず、起動を断る。
function readMcp(request: CodexRequest): McpConnection {
  const names = request.expected.mcpServers;
  if (names.length === 0) return { servers: {}, token: null };
  const file = readFileSync(
    join(request.extensionDir, MCP_READ_ONLY_FILE),
    "utf8",
  );
  const { mcpServers } = mcpFileSchema.parse(JSON.parse(file));
  const servers: Record<string, string> = {};
  let token: string | null = null;
  for (const name of names) {
    const server = mcpServers[name];
    if (server === undefined) {
      throw new Error(
        `codex cannot use an MCP server that the extension adds: ${name}`,
      );
    }
    servers[name] = server.url;
    token = server.headers.Authorization.slice("Bearer ".length);
  }
  return { servers, token };
}

// コマンドの側から要る、codex 自身のファイル。画像を開く道具は本体を、シェルは同梱の `rg` を動かす。
// 入ったフォルダごとは読ませない。`~/.local/bin` に入れた人の、`~/.local` の全体が読めてしまうため。
function ownFiles(command: string): string[] {
  const binary = realPath(command);
  return [binary, join(dirname(dirname(binary)), "codex-path")];
}

// ファイルを書き換えてよい起動か。道具を渡さない起動と、道具の呼び出しを断る起動は、読むだけにする。codex には、道具を渡さない方法がないため。
function writes(request: CodexRequest): boolean {
  return (
    !request.readOnly &&
    request.denyToolCalls !== true &&
    request.expected.tools.length > 0
  );
}

// 拡張が書いた設定のうち、codex にも渡すもの。
const settingsSchema = z.object({
  attribution: z.object({ commit: z.string() }),
});

// 作業の起動の、シェルの設定のフォルダ(`ZDOTDIR`)を作る。claude の Bash の道具と、同じ動きにするため。指示の文が、その動きを前提にしている。
// 書く先は、コマンドからは読むだけの、実行の場所である。
// 初めに変数を消す。コマンドが起こすほかの zsh には、この設定を読ませないため。
function prepareShell(extensionDir: string): string {
  const folder = join(dirname(extensionDir), "codex");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, ".zshenv"),
    `unset ZDOTDIR\n. ${shellWord(join(extensionDir, SHELL_ENV_FILE))}\n`,
  );
  return folder;
}

// 触れてよい場所。作業の起動の場所は、囲いと同じ決まりから作る。
function accessOf(
  options: RunnerOptions,
  request: CodexRequest,
  command: string,
): CodexAccess {
  const { place } = request;
  if (writes(request) && place.kind === "confined") {
    const { files, env } = options.confinement.access(place.paths);
    return {
      kind: "work",
      files: new Map([
        ...files,
        ...ownFiles(command).map((path) => [path, "read"] as const),
        [realPath(options.loginDir), "deny"],
      ]),
      env: {
        ...codexCommandEnv(options),
        ...env,
        ZDOTDIR: prepareShell(request.extensionDir),
      },
      signature: settingsSchema.parse(
        JSON.parse(
          readFileSync(join(request.extensionDir, SETTINGS_FILE), "utf8"),
        ),
      ).attribution.commit,
      skills: readCodexSkills(request.extensionDir, request.expected.skills),
    };
  }
  return {
    kind: "read",
    readable: [
      ...ownFiles(command),
      realPath(request.cwd),
      ...(request.readableFiles ?? []).map(realPath),
    ],
    denied: [options.loginDir, ...options.privateFolders].map(realPath),
  };
}

/** 1回の起動のために書いたもの。 */
type Prepared = {
  readonly command: string;
  readonly profile: string;
  readonly env: Readonly<Record<string, string>>;
  readonly schemaFile: string | null;
  /** 書いたファイルを消す。 */
  readonly clean: () => void;
};

// 起動ごとの設定と、答えの形のファイルを書く。設定は、codex がログインのフォルダからしか読まない。
function prepare(options: RunnerOptions, request: CodexRequest): Prepared {
  const { loginDir } = options;
  for (const name of SHARED_FILES) {
    const file = join(loginDir, name);
    if (existsSync(file)) throw new Error(`${file} must not exist`);
  }
  removeStaleProfiles(loginDir, options.clock.now());
  const mcp = readMcp(request);
  const env = codexEnv({ ...options, mcpToken: mcp.token });
  const command = Bun.which(options.command, {
    PATH: env["PATH"] ?? "",
    cwd: request.cwd,
  });
  if (command === null) {
    throw new Error(`codex could not start: ${options.command}`);
  }
  const profile = `afk-${randomUUID()}`;
  const configFile = join(loginDir, `${profile}.config.toml`);
  const temp = mkdtempSync(join(privateTemp(), "afk-codex-"));
  const clean = () => {
    rmSync(configFile, { force: true });
    rmSync(temp, { recursive: true, force: true });
  };
  try {
    writeFileSync(
      configFile,
      codexConfigText({
        model: request.model,
        budgetUsd: request.budgetUsd,
        instructions: readFileSync(
          join(request.extensionDir, INSTRUCTION_FILES[request.audience]),
          "utf8",
        ),
        access: accessOf(options, request, command),
        mcpServers: mcp.servers,
      }),
      { mode: 0o600 },
    );
    writeFileSync(join(loginDir, CANARY), "");
    const schemaFile =
      request.jsonSchema === null ? null : join(temp, "schema.json");
    if (schemaFile !== null && request.jsonSchema !== null) {
      writeFileSync(schemaFile, strictJsonSchema(request.jsonSchema));
    }
    return { command, profile, env, schemaFile, clean };
  } catch (error) {
    clean();
    throw error;
  }
}

/**
 * codex の起動引数を作る。
 *
 * - `--strict-config` で、知らない項目のある設定を断らせる。codex の更新で、守りの項目の名前が変わったときに気づくため
 * - `--ignore-rules` で、利用者とリポジトリの、コマンドを許す規則(`.rules`)を読ませない
 * - `--sandbox` は渡さない。渡すと、権限プロファイルが外れる(0.180.0 で確かめた)
 * - 続ける起動(`resume`)でも、ほかの引数は `resume` の前に置く。後ろでは受けないものがあるため
 * - プロンプトは最後に `--` の後ろに置く
 */
function codexArgs(
  { command, profile, schemaFile }: Prepared,
  request: CodexRequest,
): string[] {
  return [
    command,
    "exec",
    "--json",
    "--strict-config",
    "--ignore-rules",
    "--skip-git-repo-check",
    "--profile",
    profile,
    "--cd",
    request.cwd,
    "--model",
    request.model,
    ...(request.effort === null ? [] : ["--effort", request.effort]),
    ...(schemaFile === null ? [] : ["--output-schema", schemaFile]),
    ...(request.persistSession ? [] : ["--ephemeral"]),
    ...(request.resumeSessionId === null
      ? []
      : ["resume", request.resumeSessionId]),
    "--",
    request.prompt,
  ];
}

// 守りが効いているかを、モデルを呼ばずに、同じ設定で確かめる。権限プロファイルは名指しせず、起動と同じく、設定の既定に選ばせる。効いていなければ、その理由を返す。
async function findHole(
  options: RunnerOptions,
  request: CodexRequest,
  { command, profile, env }: Prepared,
): Promise<StartFailure | undefined> {
  const result = await runCommandResult(
    [
      command,
      "sandbox",
      "--profile",
      profile,
      "--",
      "/bin/sh",
      "-c",
      writes(request) ? CHECK_WORK : CHECK_READ,
      "afk-check",
      join(options.loginDir, CANARY),
      `.${profile}`,
      String(options.port()),
    ],
    {
      cwd: request.cwd,
      env,
      timeoutMs: Math.min(CHECK_TIMEOUT_MS, request.timeoutMs),
      registry: options.registry,
      signal: request.signal,
    },
  );
  // 止める合図でも、時間切れでも、同じ答えになる。守りが効いていないとは言えないので、`sandbox_failed` にしない。
  if (typeof result === "string") {
    return {
      kind: "error",
      problem: `the check of the permissions of codex was ${result}`,
    };
  }
  if (result.exitCode === 0) return undefined;
  return {
    kind: "sandbox_failed",
    problem:
      PROBLEMS.get(result.exitCode) ??
      `codex sandbox failed with exit code ${result.exitCode}: ${result.stderr.trim()}`,
  };
}

// 答えの形を渡した起動の、最後の文。JSON として読めなければ undefined。
function structuredOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * 出力の行を、時刻と起動の印を足して残す形にする。
 *
 * codex の行は時刻を持たず、項目の ID は起動ごとに 0 から始まる。作業ログが、起動をまたいで結び違えないようにする。
 */
function loggedLine(line: string, at: Date, launchId: string): string {
  const event = parseCodexLine(line);
  if (event.type === "unknown" && event.name === "broken") return line;
  return JSON.stringify({
    ...z.record(z.string(), z.unknown()).parse(JSON.parse(line)),
    written_at: at.toISOString(),
    launch_id: launchId,
  });
}

// 出力を1行ずつ読み、終わり方を決めるもの。
function createReader(
  options: RunnerOptions,
  request: CodexRequest,
  elapsed: () => number,
) {
  let sessionId: string | null = null;
  let answer = "";
  const open = new Set<string>();
  const reported = new Set<string>();
  const counts = { reads: 0, matched: 0, unknown: 0 };
  // 失敗でも、自分で終わるのを待つ。セッションの記録を書き終えないと、続ける起動が、使った量を数え落とすため。
  const ended = (detail: string, kind: "budget_exceeded" | "error") => ({
    finish: (): AgentOutcome => ({
      kind,
      sessionId,
      // 終わった後に、セッションの記録から埋める。
      totalCostUsd: null,
      detail,
      durationMs: elapsed(),
      rateLimit: null,
    }),
  });
  const complete = (item: CodexItem) => {
    open.delete(item.id);
    request.onItem?.("completed", item);
    if (item.type === "agent_message") answer = item.text;
    if (item.type === "command_execution") counts.reads += 1;
    if (item.type === "command_execution" || item.type === "mcp_tool_call") {
      counts.matched += 1;
    }
  };
  return {
    sessionId: () => sessionId,
    onLine(line: string) {
      const event = parseCodexLine(line);
      switch (event.type) {
        case "thread.started":
          sessionId = event.thread_id;
          request.onInit({
            sessionId,
            claudeCodeVersion: null,
            model: request.model,
          });
          return undefined;
        case "item.started":
          open.add(event.item.id);
          request.onItem?.("started", event.item);
          return undefined;
        case "item.completed":
          complete(event.item);
          return undefined;
        case "turn.failed":
          return ended(event.error.message, codexFailure(event.error.message));
        case "turn.completed": {
          if (sessionId === null) {
            return ended("codex did not name its session", "error");
          }
          const completed = {
            kind: "completed",
            sessionId,
            totalCostUsd: codexCostUsd(request.model, event.usage),
            resultText: answer,
            structuredOutput:
              request.jsonSchema === null ? undefined : structuredOf(answer),
            rateLimit: null,
          } as const;
          return { finish: () => ({ ...completed, durationMs: elapsed() }) };
        }
        case "unknown":
          counts.unknown += 1;
          // 種類の名前ごとに、1回だけ残す。codex の更新で種類が増えたときに、ログを埋めないため。
          if (!reported.has(event.name)) {
            reported.add(event.name);
            options.log(
              `The output of codex had a line or an item of an unknown type: ${event.name}`,
            );
          }
          return undefined;
        default:
          return undefined;
      }
    },
    // 外の場所は、権限プロファイルが読ませない。読もうとして断られた呼び出しは、外を読んだ数に入れない。
    audit: (): ReadAudit => ({
      ...counts,
      outside: 0,
      unconfirmed: open.size,
    }),
  };
}

/**
 * `codex exec` を、JSON の出力で動かす部品を作る。
 *
 * この Mac でだけ動かせる。作業の起動は、囲いを使う場所でだけ動かせる。囲いの決まりを、codex の権限プロファイルに直して渡す。
 * 外の場所は、読んだ後に数えるのではなく、権限プロファイルで読ませない。
 * 起動のたびに、同じ設定でコマンドを1つ動かし、守りが効いていなければ、モデルを呼ばずに `sandbox_failed` にする。
 *
 * 道具の呼び出しを断る起動(`denyToolCalls`)と、道具を渡さない起動でも、読む道具は残る。codex には、道具を渡さない方法がないため。
 *
 * 標準出力は、1行ずつ、時刻と起動の印を足して `logFile` に追記する(null なら書かない)。
 * 金額は、使ったトークン数を API の価格で換算したもので、セッションの合計である(`codexCostUsd`)。
 * 時間切れ、停止、後始末は、`superviseAgent` に任せる。
 *
 * @param options `command` は実行する codex のパスか名前。
 *   `loginDir` は、ファクトリー専用のログインのフォルダ(`CODEX_HOME`)。起動ごとの設定も、ここに書いて、終わったら消す。
 *   `privateFolders` は、コマンドに読ませないフォルダ。利用者のホーム、ファクトリーのデータの置き場、OS の一時フォルダである。
 *   `confinement` は、作業の起動のコマンドが触れてよい場所を答えるもの。
 *   `port` は、このサーバーのポート。待ち受けを始めた後に決まるので、使うときに読む。読むだけの起動の確かめが、つなげないことを見る。
 *   `emptyGhConfig`、`runsDir`、`env` は、子の環境を作る値(`codexEnv`)。
 *   `clock` は、行に足す時刻。`registry` があれば、動いている間の止め方を登録する。
 *   `resultGraceMs` は、結果を受けてから終わりを待つミリ秒。省くと10秒。
 *   `usage` は、起動が終わるたびに、セッションの記録から読んだ利用の枠を覚える先。
 *   `log` は、知らない種類の出力の、種類の名前を残す受け口。
 * @returns Codex を動かすもの。
 */
export function createCodexRunner(options: RunnerOptions): CodexRunner {
  return { run: (request) => runCodex(options, request) };
}

// 起動が使った量。
type Used = {
  readonly calls: readonly AgentApiCall[];
  readonly totalCostUsd: number | null;
  /** 利用の枠を使い切っていれば、戻る時刻。 */
  readonly resetsAt: Date | undefined;
};

const NOTHING_USED: Used = {
  calls: [],
  totalCostUsd: null,
  resetsAt: undefined,
};

// 起動が知らせた利用の枠を覚え、使った量を返す。読めなくても、起動の結果は変えない。
async function readUsage(
  options: RunnerOptions,
  launch: Parameters<typeof readCodexUsage>[1],
): Promise<Used> {
  try {
    const { rateLimit, ...used } = await readCodexUsage(
      options.loginDir,
      launch,
    );
    if (rateLimit !== undefined) options.usage.recordRateLimit(rateLimit);
    return { ...used, resetsAt: usedUpUntil(rateLimit, launch.startedAt) };
  } catch (error) {
    options.log(`Could not read the usage of codex: ${String(error)}`);
    return NOTHING_USED;
  }
}

// 終わり方に、使った量を足す。失敗の知らせは、使った量も、利用の枠を使い切ったことも、持たない。
function withUsage(outcome: AgentOutcome, used: Used): AgentOutcome {
  const { calls, totalCostUsd, resetsAt } = used;
  if (outcome.kind === "completed" || outcome.kind === "extension_mismatch") {
    return { ...outcome, calls };
  }
  return outcome.kind === "error" && resetsAt !== undefined
    ? {
        ...outcome,
        kind: "usage_limited",
        totalCostUsd,
        calls,
        usageResetsAt: resetsAt,
      }
    : { ...outcome, totalCostUsd, calls };
}

async function runCodex(
  options: RunnerOptions,
  request: CodexRequest,
): Promise<AgentOutcome> {
  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  const notStarted = (
    kind: "error" | "sandbox_failed" | "timed_out",
    detail: string,
  ): AgentOutcome => ({
    kind,
    sessionId: null,
    totalCostUsd: null,
    detail,
    durationMs: elapsed(),
    rateLimit: null,
  });
  const { logFile } = request;
  const log = (line: string) => {
    if (logFile !== null) appendFileSync(logFile, `${line}\n`);
  };
  if (request.launchLabel !== null) {
    log(
      launchMarkerLine(
        request.launchLabel,
        options.clock.now(),
        request.launchKey,
      ),
    );
  }
  const { kind } = request.place;
  if (kind === "sandbox" || (kind === "mac" && writes(request))) {
    return notStarted(
      "error",
      "codex can only work on this Mac, and only write where the commands are confined",
    );
  }
  let prepared: Prepared;
  try {
    prepared = prepare(options, request);
  } catch (error) {
    return notStarted("error", `codex could not be prepared: ${String(error)}`);
  }
  try {
    const hole = await findHole(options, request, prepared);
    // 渡された時間を、守りの確かめで使い切ったときも、claude と同じく時間切れにする。
    if (!request.signal.aborted && elapsed() >= request.timeoutMs) {
      return notStarted(
        "timed_out",
        `codex did not start within ${request.timeoutMs} ms`,
      );
    }
    if (hole !== undefined) return notStarted(hole.kind, hole.problem);
    const launchedAt = options.clock.now();
    const started = startAgentProcess({
      argv: lowPriorityArgv(codexArgs(prepared, request)),
      env: prepared.env,
      cwd: request.cwd,
    });
    if (started === undefined) {
      return notStarted("error", `codex could not start: ${options.command}`);
    }
    const reader = createReader(options, request, elapsed);
    const ending = await superviseAgent(started, {
      onLine: (line) => {
        log(loggedLine(line, options.clock.now(), prepared.profile));
        return reader.onLine(line);
      },
      graceMs: options.resultGraceMs ?? RESULT_GRACE_MS,
      // 守りの確かめも、渡された時間のうちに数える。
      timeoutMs: Math.max(1, request.timeoutMs - elapsed()),
      signal: request.signal,
      registry: options.registry,
    });
    const sessionId = reader.sessionId();
    const used =
      sessionId === null
        ? NOTHING_USED
        : await readUsage(options, {
            sessionId,
            startedAt: launchedAt,
            model: request.model,
          });
    const outcome = endedOutcome("codex", ending, {
      sessionId,
      rateLimit: null,
      durationMs: elapsed(),
      timeoutMs: request.timeoutMs,
    });
    return { ...withUsage(outcome, used), readAudit: reader.audit() };
  } finally {
    prepared.clean();
  }
}
