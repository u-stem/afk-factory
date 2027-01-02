import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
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
import { codexCostUsd, type CodexModel } from "@/server/domain/codex-model";
import {
  INSTRUCTION_FILES,
  MCP_READ_ONLY_FILE,
} from "@/server/domain/extension";
import { codexEnv } from "@/server/infrastructure/agent/agent-env";
import {
  endedOutcome,
  startAgentProcess,
  superviseAgent,
} from "@/server/infrastructure/agent/agent-process";
import {
  CODEX_PERMISSIONS,
  codexConfigText,
} from "@/server/infrastructure/agent/codex-config";
import {
  codexFailure,
  parseCodexLine,
} from "@/server/infrastructure/agent/codex-events";
import { launchMarkerLine } from "@/server/infrastructure/agent/launch-marker";
import { privateTemp } from "@/server/infrastructure/private-temp";
import { lowPriorityArgv } from "@/server/infrastructure/process/low-priority";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

type RunnerOptions = {
  readonly command: string;
  readonly loginDir: string;
  readonly home: string;
  readonly dataFolders: readonly string[];
  readonly emptyGhConfig: string;
  readonly runsDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly clock: Clock;
  readonly registry?: ProcessRegistry;
  readonly resultGraceMs?: number;
  readonly log: (message: string) => void;
};

/** Codex のモデルで動かす起動。 */
export type CodexRequest = AgentRequest & { readonly model: CodexModel };

/** Codex を動かすもの。 */
export type CodexRunner = {
  /**
   * codex を1回起動し、終わるまで待つ。
   *
   * @param request 起動の値。読むだけの起動(`readOnly`)だけを動かせる。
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
const SHARED_FILES = ["config.toml", "AGENTS.md", "AGENTS.override.md"];

// 守りの確かめの、目印のファイルの名前。ログインのフォルダに置くので、コマンドからは読めないはずである。
const CANARY = "confinement-check";

// `$1` を読めるか、作業のフォルダに書ければ、守りが効いていない。作業のフォルダを読めなければ、作業ができない。
const CHECK = `/bin/cat "$1" >/dev/null 2>&1 && exit 3
/usr/bin/touch "$2" 2>/dev/null && { /bin/rm -f "$2"; exit 4; }
/bin/ls . >/dev/null 2>&1 || exit 5`;

const PROBLEMS: ReadonlyMap<number, string> = new Map([
  [3, "the commands could still read the login of codex"],
  [4, "the commands could still write in the working folder"],
  [5, "the commands could not read the working folder"],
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
    if (server === undefined) throw new Error(`no MCP server named ${name}`);
    servers[name] = server.url;
    token = server.headers.Authorization.slice("Bearer ".length);
  }
  return { servers, token };
}

// リンクをたどった後のパス。codex は、たどった後のパスで比べる。開発の置き場など、まだないものは、そのまま使う。
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

// コマンドの側から要る、codex 自身のファイル。画像を開く道具は本体を、シェルは同梱の `rg` を動かす。
// 入ったフォルダごとは読ませない。`~/.local/bin` に入れた人の、`~/.local` の全体が読めてしまうため。
function ownFiles(command: string): string[] {
  const binary = real(command);
  return [binary, join(dirname(dirname(binary)), "codex-path")];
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
        readable: [
          ...ownFiles(command),
          realpathSync(request.cwd),
          ...(request.readableFiles ?? []).map(real),
        ],
        denied: [options.home, loginDir, ...options.dataFolders].map(real),
        mcpServers: mcp.servers,
      }),
      { mode: 0o600 },
    );
    writeFileSync(join(loginDir, CANARY), "");
    const schemaFile =
      request.jsonSchema === null ? null : join(temp, "schema.json");
    if (schemaFile !== null && request.jsonSchema !== null) {
      writeFileSync(schemaFile, request.jsonSchema);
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

// 守りが効いているかを、モデルを呼ばずに、同じ設定で確かめる。効いていなければ、その理由を返す。
async function findHole(
  options: RunnerOptions,
  request: CodexRequest,
  { command, profile, env }: Prepared,
): Promise<string | undefined> {
  const result = await runCommandResult(
    [
      command,
      "sandbox",
      "--profile",
      profile,
      "--permission-profile",
      CODEX_PERMISSIONS,
      "--",
      "/bin/sh",
      "-c",
      CHECK,
      "afk-check",
      join(options.loginDir, CANARY),
      join(request.cwd, `.${profile}`),
    ],
    {
      cwd: request.cwd,
      env,
      timeoutMs: CHECK_TIMEOUT_MS,
      registry: options.registry,
    },
  );
  if (typeof result === "string") {
    return `the check of the permissions of codex was ${result}`;
  }
  if (result.exitCode === 0) return undefined;
  return (
    PROBLEMS.get(result.exitCode) ??
    `codex sandbox failed with exit code ${result.exitCode}: ${result.stderr.trim()}`
  );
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
  const counts = { reads: 0, matched: 0, unknown: 0 };
  const ended = (detail: string, kind: "budget_exceeded" | "error") => ({
    stop: {
      kind,
      sessionId,
      // 失敗の知らせは、使った量を持たない。同じセッションの次の結果が、合計として持つ。
      totalCostUsd: null,
      detail,
      durationMs: elapsed(),
      rateLimit: null,
    } satisfies AgentOutcome,
  });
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
          return undefined;
        case "item.completed": {
          const { item } = event;
          open.delete(item.id);
          if (item.type === "agent_message") answer = item.text;
          if (item.type === "command_execution") counts.reads += 1;
          if (
            item.type === "command_execution" ||
            item.type === "mcp_tool_call"
          ) {
            counts.matched += 1;
          }
          return undefined;
        }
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
          options.log(
            `The output of codex had a line or an item of an unknown type: ${event.name}`,
          );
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
 * 動かせるのは、読むだけの起動を、この Mac で動かすときだけである。
 * 外の場所は、読んだ後に数えるのではなく、権限プロファイルで読ませない。
 * 起動のたびに、同じ設定でコマンドを1つ動かし、守りが効いていなければ、モデルを呼ばずに `sandbox_failed` にする。
 *
 * 標準出力は、1行ずつ、時刻と起動の印を足して `logFile` に追記する。
 * 金額は、使ったトークン数を API の価格で換算したもので、セッションの合計である(`codexCostUsd`)。
 * 時間切れ、停止、後始末は、`superviseAgent` に任せる。
 *
 * @param options `command` は実行する codex のパスか名前。
 *   `loginDir` は、ファクトリー専用のログインのフォルダ(`CODEX_HOME`)。起動ごとの設定も、ここに書いて、終わったら消す。
 *   `home` は利用者のホーム、`dataFolders` はファクトリーのデータの置き場。どちらも、コマンドに読ませない。
 *   `emptyGhConfig`、`runsDir`、`env` は、子の環境を作る値(`codexEnv`)。
 *   `clock` は、行に足す時刻。`registry` があれば、動いている間の止め方を登録する。
 *   `resultGraceMs` は、結果を受けてから終わりを待つミリ秒。省くと10秒。
 *   `log` は、知らない種類の出力の、種類の名前を残す受け口。
 * @returns Codex を動かすもの。
 */
export function createCodexRunner(options: RunnerOptions): CodexRunner {
  return { run: (request) => runCodex(options, request) };
}

async function runCodex(
  options: RunnerOptions,
  request: CodexRequest,
): Promise<AgentOutcome> {
  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  const notStarted = (
    kind: "error" | "sandbox_failed",
    detail: string,
  ): AgentOutcome => ({
    kind,
    sessionId: null,
    totalCostUsd: null,
    detail,
    durationMs: elapsed(),
    rateLimit: null,
  });
  if (request.launchLabel !== null) {
    appendFileSync(
      request.logFile,
      `${launchMarkerLine(request.launchLabel, options.clock.now(), request.launchKey)}\n`,
    );
  }
  if (!request.readOnly || request.place.kind !== "mac") {
    return notStarted("error", "codex can only read, and only on this Mac");
  }
  let prepared: Prepared;
  try {
    prepared = prepare(options, request);
  } catch (error) {
    return notStarted("error", `codex could not be prepared: ${String(error)}`);
  }
  try {
    const hole = await findHole(options, request, prepared);
    if (hole !== undefined) return notStarted("sandbox_failed", hole);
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
        appendFileSync(
          request.logFile,
          `${loggedLine(line, options.clock.now(), prepared.profile)}\n`,
        );
        return reader.onLine(line);
      },
      graceMs: options.resultGraceMs ?? RESULT_GRACE_MS,
      timeoutMs: request.timeoutMs,
      signal: request.signal,
      registry: options.registry,
    });
    const outcome = endedOutcome("codex", ending, {
      sessionId: reader.sessionId(),
      rateLimit: null,
      durationMs: elapsed(),
      timeoutMs: request.timeoutMs,
    });
    return { ...outcome, readAudit: reader.audit() };
  } finally {
    prepared.clean();
  }
}
