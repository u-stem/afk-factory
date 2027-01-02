import { writeFileSync } from "node:fs";
import { join } from "node:path";

import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type {
  AssistantAgent,
  AssistantAgentEvent,
  AssistantOutcome,
  AssistantRequest,
} from "@/server/application/ports/assistant-agent";
import type { Clock } from "@/server/application/ports/clock";
import {
  ASSISTANT_PERMISSION_MODE,
  ASSISTANT_SERVER_NAME,
  ASSISTANT_TOOLS,
  assistantToolName,
  hasOnlyAssistantTools,
} from "@/server/domain/assistant-tools";
import { mergeUsageWindows } from "@/server/domain/usage-window";
import {
  AGENT_CACHE_ENV,
  AGENT_REPORTS_OFF_ENV,
  agentEnv,
} from "@/server/infrastructure/agent/agent-env";
import { readAssistantLine } from "@/server/infrastructure/agent/assistant-stream";
import {
  isUsageLimited,
  judgeResult,
  parseStreamLine,
  toInitEvent,
  toRateLimit,
} from "@/server/infrastructure/agent/stream-json";
import { forEachLine } from "@/server/infrastructure/process/for-each-line";
import { lowPriorityArgv } from "@/server/infrastructure/process/low-priority";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { killProcessGroup } from "@/server/infrastructure/process/spawn-command";

type RunnerOptions = {
  readonly command: string;
  readonly loginDir: string;
  readonly emptyGhConfig: string;
  readonly runsDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly clock: Clock;
  readonly registry: ProcessRegistry;
  /** 道具の入口の URL。ポートは待ち受けを始めた後に決まるので、起こすときに読む。 */
  readonly mcpUrl: () => string;
};

const SYSTEM_PROMPT_FILE = "system-prompt.md";
const MCP_CONFIG_FILE = "mcp.json";

// アシスタントの起動にだけ足す変数。
const ASSISTANT_ENV: Readonly<Record<string, string>> = {
  // 渡さないと、道具の一覧が後回しになり、起動時の道具の突き合わせも、最初の呼び出しも、できないことがある。
  ENABLE_TOOL_SEARCH: "false",
  // 頼む文の中の `@パス` の展開を、添付ごと止める。`agentEnv` が止めるのは中身だけで、「道具で読め」という添え書きが残るため。
  // 実行では使えない(skill の一覧が消える)が、ここでは skill を渡さない。
  CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
};

/**
 * claude の起動引数を作る。
 *
 * 実行の起動(`claudeArgs`)とは分ける。拡張も作業ログも持たず、途中の文字を受け取るため。
 *
 * - `--setting-sources ""` で、利用者とプロジェクトの設定、フック、plugin を読ませない。CLAUDE.md とメモリは、環境変数(`agentEnv`)で止める
 * - `--tools ""` で、組み込みの道具をすべて外す。ファイルを読む道具も、シェルも、ネットワークの道具も渡らない
 * - `--strict-mcp-config` と `--mcp-config` で、MCP サーバーを、ファクトリーの入口の1つだけにする
 * - `--allowedTools` で、3つの道具だけを許す。`dontAsk` は、許していない呼び出しを、尋ねずに断る
 * - `--disable-slash-commands` で、skill を使わせない
 * - `--no-session-persistence` で、質問と答えを、ログインのフォルダに残さない
 * - 頼む文は最後に `--` の後ろに置く。値を取る引数が、続く値を飲み込むため
 *
 * @public
 * @param command 実行する claude のパスか名前。
 * @param request 起動の値。
 * @returns コマンドの名前を先頭にした、引数の並び。
 */
export function assistantArgs(
  command: string,
  request: AssistantRequest,
): string[] {
  return [
    command,
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--mcp-config",
    join(request.cwd, MCP_CONFIG_FILE),
    "--tools",
    "",
    "--allowedTools",
    ASSISTANT_TOOLS.map(assistantToolName).join(","),
    "--permission-mode",
    ASSISTANT_PERMISSION_MODE,
    "--disable-slash-commands",
    "--no-session-persistence",
    "--system-prompt-file",
    join(request.cwd, SYSTEM_PROMPT_FILE),
    "--max-budget-usd",
    String(request.budgetUsd),
    ...(request.model === null ? [] : ["--model", request.model]),
    ...(request.effort === null ? [] : ["--effort", request.effort]),
    "--",
    request.prompt,
  ];
}

// 起動が読む2つのファイルを書く。接続の値を含むので、本人だけが読めるようにする。
function writeFiles(request: AssistantRequest, mcpUrl: string): void {
  const mode = { mode: 0o600 };
  const config = {
    mcpServers: {
      [ASSISTANT_SERVER_NAME]: {
        type: "http",
        url: mcpUrl,
        headers: { Authorization: `Bearer ${request.token}` },
      },
    },
  };
  writeFileSync(
    join(request.cwd, SYSTEM_PROMPT_FILE),
    request.systemPrompt,
    mode,
  );
  writeFileSync(
    join(request.cwd, MCP_CONFIG_FILE),
    JSON.stringify(config),
    mode,
  );
}

// 止めるときに子孫ごと止められるよう、自分のプロセスグループの長として起動する(`agent-process.ts` と同じ)。
// 標準エラーは読まない。質問の文を含みうるので、ログにも残さないため。
function spawnAssistant(options: RunnerOptions, request: AssistantRequest) {
  const env = {
    ...agentEnv({
      ...options,
      disableGitHooks: true,
      readsMiseConfig: false,
    }),
    ...AGENT_CACHE_ENV,
    ...AGENT_REPORTS_OFF_ENV,
    ...ASSISTANT_ENV,
  };
  const command = Bun.which(options.command, {
    PATH: env.PATH ?? "",
    cwd: request.cwd,
  });
  if (command === null) return undefined;
  try {
    writeFiles(request, options.mcpUrl());
    return Bun.spawn(lowPriorityArgv(assistantArgs(command, request)), {
      cwd: request.cwd,
      detached: true,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      env,
    });
  } catch {
    return undefined;
  }
}

type Ending = Pick<AssistantOutcome, "kind" | "costUsd">;

/** 出力の行を読むもの。 */
type LineReader = {
  /**
   * 1行を読む。
   *
   * @returns ここで終わると決まったときの、終わり方。続けるなら undefined。
   */
  read(line: string): Ending | undefined;
  rateLimit(): RateLimitInfo | null;
};

// 行を読み、文字と道具の呼び出しを `onEvent` に渡す。道具を確かめる前(`system/init` の前)の文字は渡さない。
function createLineReader(
  clock: Clock,
  onEvent: (event: AssistantAgentEvent) => void,
): LineReader {
  let verified = false;
  let rateLimit: RateLimitInfo | null = null;
  const wrongTools: Ending = { kind: "wrong_tools", costUsd: null };

  function readLimit(arrived: RateLimitInfo): Ending | undefined {
    // 1つの知らせが、すべての枠を載せるとは限らないので、枠だけを名前ごとに重ねる。
    const known = rateLimit?.windows ?? [];
    const windows = mergeUsageWindows(known, arrived.windows, clock.now());
    rateLimit = { ...arrived, windows };
    return isUsageLimited(arrived)
      ? { kind: "usage_limited", costUsd: null }
      : undefined;
  }

  return {
    read(line) {
      const event = parseStreamLine(line);
      switch (event?.type) {
        case undefined:
          if (verified) readAssistantLine(line).forEach(onEvent);
          return undefined;
        case "system":
          verified = hasOnlyAssistantTools(toInitEvent(event));
          return verified ? undefined : wrongTools;
        case "rate_limit_event":
          return readLimit(toRateLimit(event, clock.now()));
        case "result": {
          if (!verified) return wrongTools;
          const judged = judgeResult(event);
          if (judged.kind === "completed") {
            onEvent({ type: "answer", text: judged.resultText });
          }
          return { kind: judged.kind, costUsd: judged.totalCostUsd };
        }
      }
    },
    rateLimit: () => rateLimit,
  };
}

/**
 * `claude -p` を、読むだけの3つの道具だけで動かす `AssistantAgent` を作る。
 *
 * `system/init` で、道具が渡したつもりのものだけかを確かめ、違えば止める(`hasOnlyAssistantTools`)。
 * 結果を受けたら、終わりを待たずに止める。セッションの記録を残さないので、書き終えるものがないため。
 * 時間切れ、合図、サーバーの終わり(`registry`)では、子をプロセスグループごと止める。
 *
 * @param options `command` は実行する claude のパスか名前。`loginDir`、`emptyGhConfig`、`runsDir`、`env` は、子の環境を作る値(`agentEnv`)。
 * @returns エージェントの ports。
 */
export function createAssistantRunner(options: RunnerOptions): AssistantAgent {
  return {
    async answer(request, onEvent, signal) {
      // 準備の間に、画面が諦めていたら、起こさない。
      if (signal.aborted) {
        return { kind: "stopped", costUsd: null, rateLimit: null };
      }
      const child = spawnAssistant(options, request);
      if (child === undefined) {
        return { kind: "error", costUsd: null, rateLimit: null };
      }
      const reader = createLineReader(options.clock, onEvent);
      const { promise, resolve } = Promise.withResolvers<Ending>();
      let ended = false;
      const end = (ending: Ending) => {
        if (ended) return;
        ended = true;
        killProcessGroup(child.pid);
        resolve(ending);
      };
      const read = forEachLine(child.stdout, (line) => {
        if (ended) return;
        const ending = reader.read(line);
        if (ending !== undefined) end(ending);
      });
      // 子が終わったら、残った子孫を止める。子孫が出力を持ったままだと、読み終わらないため。
      const exited = child.exited.then(() => killProcessGroup(child.pid));
      const failed = () => end({ kind: "error", costUsd: null });
      void Promise.all([read, exited]).then(failed, failed);
      const stop = () => end({ kind: "stopped", costUsd: null });
      const timer = setTimeout(
        () => end({ kind: "timed_out", costUsd: null }),
        request.timeoutMs,
      );
      const untrack = options.registry.track(stop, child.pid);
      signal.addEventListener("abort", stop, { once: true });
      const ending = await promise;
      clearTimeout(timer);
      untrack();
      signal.removeEventListener("abort", stop);
      return { ...ending, rateLimit: reader.rateLimit() };
    },
  };
}
