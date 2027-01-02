import { appendFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type {
  AgentOutcome,
  AgentRequest,
  AgentRunner,
  RateLimitInfo,
} from "@/server/application/ports/agent-runner";
import type { Clock } from "@/server/application/ports/clock";
import { STRUCTURED_OUTPUT_TOOL } from "@/server/domain/agent-tools";
import {
  type ExpectedInit,
  initMismatches,
  INSTRUCTION_FILES,
  MCP_READ_ONLY_FILE,
  SETTINGS_DENY_TOOLS_FILE,
  SETTINGS_FILE,
  SETTINGS_NO_HOOKS_FILE,
} from "@/server/domain/extension";
import {
  GUARDED_READ_TOOLS,
  READ_GUARD_MINIMUM_VERSION,
  SETTINGS_READ_GUARD_FILE,
  supportsReadGuard,
} from "@/server/domain/read-guard";
import { urlFrom } from "@/server/domain/run-place";
import { mergeUsageWindows } from "@/server/domain/usage-window";
import {
  AGENT_CACHE_ENV,
  AGENT_REPORTS_OFF_ENV,
  agentEnv,
  agentShellEnv,
  agentTelemetryEnv,
  confinedShellEnv,
  sandboxedAgentEnv,
} from "@/server/infrastructure/agent/agent-env";
import {
  type AgentLaunch,
  endedOutcome,
  startAgentProcess,
  type StartFailure,
  superviseAgent,
} from "@/server/infrastructure/agent/agent-process";
import { createGuardedCallWatcher } from "@/server/infrastructure/agent/guarded-calls";
import { launchMarkerLine } from "@/server/infrastructure/agent/launch-marker";
import { withoutImageData } from "@/server/infrastructure/agent/log-image-data";
import { createReadAuditor } from "@/server/infrastructure/agent/read-audit";
import {
  isUsageLimited,
  judgeResult,
  parseStreamLine,
  type ResultJudgement,
  toInitEvent,
  toRateLimit,
} from "@/server/infrastructure/agent/stream-json";
import type { ConfinedAgent } from "@/server/infrastructure/confinement/confinement";
import { privateTemp } from "@/server/infrastructure/private-temp";
import { lowPriorityArgv } from "@/server/infrastructure/process/low-priority";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  enterSandbox,
  type SandboxEntry,
} from "@/server/infrastructure/sandbox/sandbox-process";

type RunnerOptions = {
  readonly command: string;
  readonly loginDir: string;
  readonly emptyGhConfig: string;
  readonly runsDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** 利用の枠を重ねるときに、解けた枠を見分ける今の時刻を決める。利用の上限の知らせを受け取った時刻(`RateLimitInfo.observedAt`)も、この時計で決める。 */
  readonly clock: Clock;
  readonly registry?: ProcessRegistry;
  /** claude が動かすコマンドを、囲いに通させるもの。なければ、囲いを使う起動はできない。 */
  readonly confinement?: ConfinedAgent | undefined;
  /** VM の中へ入る口。なければ、VM の中では起動できない。 */
  readonly sandbox?: SandboxEntry | undefined;
  readonly resultGraceMs?: number;
  /** ファクトリーの記録に残す受け口。知らない種類の出力の行の、種類の名前を残す。 */
  readonly log: (message: string) => void;
};

// `result` を受けてから、claude が自分で終わるのを待つミリ秒。
// 終わりを待つのは、セッションの記録を書き終えさせるため。過ぎたら止めて、結果のとおりに返す。
const RESULT_GRACE_MS = 10_000;

// `--json-schema` を渡すと、claude が自分で足す内蔵の道具(`STRUCTURED_OUTPUT_TOOL`)は、
// `--tools` で空にしても `system/init` に現れるので、期待する道具に足して比べる。`--tools` には渡さない。

// `system/init` と突き合わせる期待。スキーマを渡したときだけ、claude が足す道具を含める。
function expectedFor(request: AgentRequest): ExpectedInit {
  if (request.jsonSchema === null) return request.expected;
  return {
    ...request.expected,
    tools: [...request.expected.tools, STRUCTURED_OUTPUT_TOOL],
  };
}

// 渡す設定のファイル。道具を渡さない起動が先で、次に道具の呼び出しを断る起動、読むだけの起動、作業の起動の順に決める。
// 読むだけの起動も、呼び出しを断るときは、フックを切らない。切ると、断るフックも動かないため。
// 動かす道具を持つ読むだけの起動(`sharesWorkTools`)は、読む道具だけを通すフックの設定にする。
function settingsFileOf(request: AgentRequest, noTools: boolean): string {
  if (noTools) return SETTINGS_NO_HOOKS_FILE;
  if (request.denyToolCalls === true) return SETTINGS_DENY_TOOLS_FILE;
  if (guardsReads(request)) return SETTINGS_READ_GUARD_FILE;
  return request.readOnly ? SETTINGS_NO_HOOKS_FILE : SETTINGS_FILE;
}

// 動かす道具を持ったまま、読む道具だけを通すフックで守る起動か。
function guardsReads(request: AgentRequest): boolean {
  return request.sharesWorkTools === true && request.denyToolCalls !== true;
}

// 読む道具だけを通すフックの設定を、安全に使えない版の claude が起きたことの説明。起動の前に読んだ版から、変わっていることがある。
function guardMismatches(
  request: AgentRequest,
  version: string | null,
): readonly string[] {
  return guardsReads(request) && !supportsReadGuard(version)
    ? [
        `unsupported claude version for the read guard: ${version ?? "unknown"} (needs ${READ_GUARD_MINIMUM_VERSION})`,
      ]
    : [];
}

/**
 * claude の起動引数を作る。
 *
 * - `--setting-sources ""` と `CLAUDE_CODE_DISABLE_CLAUDE_MDS`、`CLAUDE_CODE_DISABLE_AUTO_MEMORY` で、利用者の設定、CLAUDE.md、メモリを読ませない
 * - 道具と権限のモードは、`system/init` と突き合わせる値をそのまま渡す。渡す値と比べる値を1か所で決めるため
 * - 指示は、届け先(`audience`)のファイルを渡す。起動の道具からは選ばない
 * - 本体の deny の規則は、`--disallowedTools` でも渡す。設定のファイルの deny と同じ規則を、起動の引数でも固定するため
 * - `--disallowedTools` は、続く値をいくつでも飲み込む。直後に別の引数が続く位置に置き、規則がないときは引数ごと省く
 * - 道具を1つも渡さない起動(PR の本文、修正依頼の答え)は、フックをすべて切る設定のファイルを渡す。止められる道具の呼び出しがなく、構造化した出力の内部の道具を止められたり、起動と終わりのフックが動いたりするため
 * - 道具の呼び出しを断る起動(`denyToolCalls`)は、道具も MCP の設定も、続ける起動(作業か、読むだけ)と同じに渡し、設定のファイルだけを、フックで呼び出しを断るものにする。道具の一覧を変えないので、続けるセッションのキャッシュを読める
 * - 道具を1つも渡さない起動には、MCP の設定も渡さない。`--tools` が絞るのは組み込みの道具だけで、MCP の道具は残るため。`--strict-mcp-config` は残すので、渡さなければ、MCP サーバーは1つもつながらない
 * - 読むだけの起動(`readOnly`)は、MCP の設定を、GitHub を読むサーバーだけの設定のファイルから渡し、フックもすべて切る。本体のほかの段が持つ MCP サーバーとフックを、読むだけの起動に渡さないため
 * - 読むだけの起動の続きで、道具の呼び出しを断る起動(`readOnly` と `denyToolCalls`)は、フックを切らず、呼び出しを断る設定のファイルを渡す。プロダクトの拡張がフックを持たないときだけ使うので、動くのは断るフックだけである
 * - 読むだけの起動が、動かす起動と同じ道具を持つとき(`sharesWorkTools`)は、フックを切らず、読む道具だけを通すフックの設定のファイルを渡す
 * - 読むだけの起動でも、期待する MCP サーバーがなければ(`expected.mcpServers` が空)、MCP の設定は渡さない。PR 前のレビューのように、GitHub も読ませない起動のためである
 * - モデルと effort(`model`、`effort`)は、選んだときだけ、`--max-budget-usd` の直後に渡す。選ばなければ、引数ごと省く
 * - 続けない起動(`persistSession` が false)には、`--no-session-persistence` を渡す。セッションの記録をディスクに残させないため
 * - プロンプトは最後に `--` の後ろに置く。値を取る引数(`--mcp-config` など)が、続く値を飲み込むため
 *
 * @public
 * @param command 実行する claude のパスか名前。
 * @param request 起動の値。
 * @returns コマンドの名前を先頭にした、引数の並び。
 */
export function claudeArgs(command: string, request: AgentRequest): string[] {
  const ext = request.extensionDir;
  const noTools = request.expected.tools.length === 0;
  // 読むだけの起動で、サーバーを1つも期待しないときも、MCP の設定を渡さない。
  const noMcp =
    noTools || (request.readOnly && request.expected.mcpServers.length === 0);
  return [
    command,
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--setting-sources",
    "",
    "--permission-mode",
    request.expected.permissionMode,
    "--strict-mcp-config",
    "--tools",
    request.expected.tools.join(","),
    ...(request.expected.disallowedTools.length === 0
      ? []
      : ["--disallowedTools", ...request.expected.disallowedTools]),
    "--append-system-prompt-file",
    join(ext, INSTRUCTION_FILES[request.audience]),
    "--settings",
    join(ext, settingsFileOf(request, noTools)),
    ...(noMcp
      ? []
      : [
          "--mcp-config",
          join(ext, request.readOnly ? MCP_READ_ONLY_FILE : "mcp.json"),
        ]),
    "--plugin-dir",
    join(ext, "plugin"),
    "--max-budget-usd",
    String(request.budgetUsd),
    // 選んだときだけ渡す。選ばない起動の引数は、選ぶ設定を足す前と同じである。
    ...(request.model === null ? [] : ["--model", request.model]),
    ...(request.effort === null ? [] : ["--effort", request.effort]),
    ...(request.resumeSessionId === null
      ? []
      : ["--resume", request.resumeSessionId]),
    ...(request.persistSession ? [] : ["--no-session-persistence"]),
    ...(request.jsonSchema === null
      ? []
      : ["--json-schema", request.jsonSchema]),
    "--",
    request.prompt,
  ];
}

// claude の起動にだけ足す環境変数。動かす場所によらず、同じにする。道具を渡さない起動にも足す。使われないだけで、害はないため。
// シェルを切り離す変数、キャッシュの保存の長さを決める変数、Anthropic への報告を止める変数である。
// 記録を送らせる変数も、claude の起動にだけ足す。起動が記録の送り先を持たなければ(`telemetry` が null)、1つも足さない。
function launchEnv(
  request: AgentRequest,
  telemetry: AgentRequest["telemetry"],
): Record<string, string> {
  return {
    ...agentShellEnv(request.extensionDir),
    ...AGENT_CACHE_ENV,
    ...AGENT_REPORTS_OFF_ENV,
    ...(telemetry === null ? {} : agentTelemetryEnv(telemetry)),
  };
}

// 作業のフォルダの mise の設定を使わせてよい起動か。読むだけの起動と、道具のない起動は、ほかの人の PR のフォルダで動くことがあるので、使わせない。
// 道具の呼び出しを断る起動(`denyToolCalls`)は、続ける起動と同じにする。作業の続きなら、もうコマンドを動かしたフォルダで、同じ MCP サーバーを起こすため。
function readsMiseConfig(request: AgentRequest): boolean {
  return !request.readOnly && request.expected.tools.length > 0;
}

// 囲いを使う起動に足す環境変数。使わない起動では、空である。
// 前置きと一時ファイルは、実行の場所に置く。囲いの中からは、読むだけの場所である。
function confinementEnv(
  { confinement, loginDir, runsDir }: RunnerOptions,
  request: AgentRequest,
): { readonly env: Record<string, string> } | StartFailure {
  const { place } = request;
  if (place.kind !== "confined") return { env: {} };
  if (confinement === undefined) {
    return {
      kind: "sandbox_failed",
      problem: "the confinement is not available",
    };
  }
  try {
    const env = confinement.wrapAgent(place.paths, {
      dir: join(dirname(request.extensionDir), "claude"),
      loginDir,
      env: confinedShellEnv(runsDir),
    });
    return { env };
  } catch (error) {
    return {
      kind: "sandbox_failed",
      problem: `the commands of claude could not be confined: ${String(error)}`,
    };
  }
}

// サーバーより低い優先度で起動する(`lowPriorityArgv`)。
// `nice` を通すと、claude が見つからなくても起動は成り立つので、先に子の PATH で探し、なければ起動しない。
function launchOnMac(
  options: RunnerOptions,
  request: AgentRequest,
): AgentLaunch | StartFailure {
  const confined = confinementEnv(options, request);
  if ("problem" in confined) return confined;
  const env = {
    ...agentEnv({
      ...options,
      disableGitHooks: true,
      readsMiseConfig: request.place.kind === "mac" && readsMiseConfig(request),
    }),
    ...launchEnv(request, request.telemetry),
    ...confined.env,
  };
  const { cwd } = request;
  const command = Bun.which(options.command, { PATH: env.PATH ?? "", cwd });
  if (command === null) {
    return {
      kind: "error",
      problem: `claude could not start: ${options.command}`,
    };
  }
  return { argv: lowPriorityArgv(claudeArgs(command, request)), env, cwd };
}

// VM の中の claude は、VM の `PATH` から探す。Mac の claude のパス(`options.command`)は、VM の中にない。
function launchInSandbox(
  options: RunnerOptions,
  request: AgentRequest,
  name: string,
): AgentLaunch | StartFailure {
  const { telemetry } = request;
  const env = {
    ...sandboxedAgentEnv({
      ...options,
      disableGitHooks: true,
      readsMiseConfig: readsMiseConfig(request),
    }),
    ...launchEnv(
      request,
      telemetry === null
        ? null
        : {
            ...telemetry,
            endpoint: urlFrom(request.place, telemetry.endpoint),
          },
    ),
  };
  const inside = enterSandbox(
    options.sandbox,
    { name, cwd: request.cwd, env },
    claudeArgs("claude", request),
  );
  if ("problem" in inside) return { kind: "sandbox_failed", ...inside };
  return { argv: inside.argv, env: inside.env, cwd: privateTemp(), inside };
}

// 起動する claude を、動かす場所に合わせて決める。
function launchOf(
  options: RunnerOptions,
  request: AgentRequest,
): AgentLaunch | StartFailure {
  const { place } = request;
  return place.kind === "sandbox"
    ? launchInSandbox(options, request, place.name)
    : launchOnMac(options, request);
}

/** エージェントが動いている間に見たもの。 */
type Observed = {
  sessionId: string | null;
  rateLimit: RateLimitInfo | null;
  result: ResultJudgement | undefined;
};

/**
 * `claude -p` を、stream-json の出力で動かす `AgentRunner` を作る。
 *
 * 標準出力を1行ずつ、画像の中身を除いて(`withoutImageData`) `logFile` に追記しながら、次のイベントを見る。
 * - `system/init`: セッションの ID と claude の版を `onInit` で知らせる。渡したつもりの拡張と食い違えば、止めて `extension_mismatch` にする
 * - `rate_limit_event`: 上限に達した(`rejected`)なら、止めて `usage_limited` にする。警告も含めて、最後のものを結果に持たせる。
 *   枠は、イベントごとに置き換えず、名前ごとに重ねる(`mergeUsageWindows`)。届かなかった枠は、解除の前なら覚えておく
 * - `result`: 終わり方を決める。`system/init` より先に来たら、拡張を確かめられないので `extension_mismatch` にする
 *
 * `result` を受けた後は、claude が自分で終わるのを少しだけ待ち、終わらなければ止めて結果を返す。
 *
 * 読むだけの起動(`readOnly`)は、道具の呼び出しを断るもの(`denyToolCalls`)を除き、読む道具の呼び出しも見る。読む場所が、作業のフォルダの外か、確かめられなければ、数えて結果の `readAudit` に持たせる(`createReadAuditor`)。
 *
 * 動かす道具を持つ読むだけの起動(`sharesWorkTools`)は、許した道具のほかが動いていないかも見る(`createGuardedCallWatcher`)。動いていれば、止めて `extension_mismatch` にする。
 * その起動が、読む道具だけを通すフックに頼るときは、`system/init` の版が足りなければ(`supportsReadGuard`)、止めて `extension_mismatch` にする。
 *
 * 時間切れと、`registry` からの停止では、子をプロセスグループごと止める。
 * `signal` の合図でも、子をプロセスグループごと止め、`error` にする。
 * エージェントが自分で終わったときも、残った子孫(背景で起動したサーバーなど)をプロセスグループごと止める。
 * VM の中の起動は、どう終わっても、VM の中のプロセスを止めてから返す。続きの起動と、重ならないようにするため。
 *
 * @param options `command` は実行する claude のパスか名前。
 *   `loginDir` は、ファクトリー専用のログインのフォルダ(`CLAUDE_CONFIG_DIR`)。
 *   `emptyGhConfig` は、`GH_CONFIG_DIR` に渡す空のフォルダ。
 *   `runsDir` は、実行の場所を置くフォルダ。
 *   `env` はサーバーの環境(`process.env`)。子の環境は、これから `agentEnv` で組み立てる。
 *   `clock` は、利用の枠を重ねるときの今の時刻と、利用の上限の知らせを受け取った時刻(`observedAt`)。
 *   `registry` があれば、動いている間の止め方を登録する。`stopAll` で止まると、`error` にする。
 *   `confinement` は、claude が動かすコマンドを、囲いに通させるもの。省くと、囲いを使う起動は、囲わずに動かさず `sandbox_failed` にする。
 *   `sandbox` は、VM の中へ入る口。省くと、VM の中の起動は、Mac では動かさずに `sandbox_failed` にする。
 *   `resultGraceMs` は、`result` を受けてから終わりを待つミリ秒。省くと10秒。テストが短い時間を渡す。
 * @returns エージェントの ports。
 */
export function createClaudeRunner(options: RunnerOptions): AgentRunner {
  return { run: (request) => runClaude(options, request) };
}

async function runClaude(
  options: RunnerOptions,
  request: AgentRequest,
): Promise<AgentOutcome> {
  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  // 起動の印は、起動が始まらなかったときも残すため、子を起こす前に書く。
  // 印は、エージェントの行ではないので、行の読み手(`observe`、`audit`)には渡さない。
  if (request.launchLabel !== null) {
    appendFileSync(
      request.logFile,
      `${launchMarkerLine(request.launchLabel, options.clock.now(), request.launchKey)}\n`,
    );
  }
  const notStarted = ({ kind, problem }: StartFailure): AgentOutcome => ({
    kind,
    sessionId: null,
    totalCostUsd: null,
    detail: problem,
    durationMs: elapsed(),
    rateLimit: null,
  });
  const launch = launchOf(options, request);
  if ("problem" in launch) return notStarted(launch);
  const started = startAgentProcess(launch);
  if (started === undefined) {
    return notStarted({
      kind: launch.inside === undefined ? "error" : "sandbox_failed",
      problem: `claude could not start: ${options.command}`,
    });
  }

  const expected = expectedFor(request);
  const seen: Observed = {
    sessionId: null,
    rateLimit: null,
    result: undefined,
  };
  // 読むだけの起動は、読む道具の呼び出しが、作業のフォルダの外を読んでいないかを、行ごとに数える。
  // 知らない種類の行は、種類の名前だけを、起動ごとに1回記録する。CLI の更新で、出力の形が変わったことを、後から調べるため。内容は記録しない。
  // 呼び出しをすべて断る起動は、断られた呼び出しを、読んだものとして数えないよう、確かめない。
  const audit =
    request.readOnly && request.denyToolCalls !== true
      ? createReadAuditor(
          request.cwd,
          (name) => {
            options.log(
              `The output of the agent had a line or an item of an unknown type: ${name}`,
            );
          },
          request.readableFiles,
        )
      : undefined;
  // 動かす道具を持つ読むだけの起動は、断ったはずの道具が動いていないかを、行ごとに見る。
  const watchGuard =
    request.sharesWorkTools === true
      ? createGuardedCallWatcher(
          request.denyToolCalls === true ? [] : GUARDED_READ_TOOLS,
        )
      : undefined;
  const onLine = (line: string) => {
    appendFileSync(request.logFile, `${withoutImageData(line)}\n`);
    audit?.observe(line);
    const ran = watchGuard?.(line);
    if (ran !== undefined) {
      return {
        stop: {
          kind: "extension_mismatch" as const,
          sessionId: seen.sessionId,
          mismatches: [ran],
          durationMs: elapsed(),
        },
      };
    }
    const observation = observe(
      seen,
      line,
      expected,
      elapsed,
      request,
      options.clock,
    );
    if (observation === undefined || "stop" in observation) return observation;
    const { result } = observation;
    return { finish: () => withRun(result, seen, elapsed()) };
  };

  const ending = await superviseAgent(started, {
    onLine,
    graceMs: options.resultGraceMs ?? RESULT_GRACE_MS,
    timeoutMs: request.timeoutMs,
    signal: request.signal,
    registry: options.registry,
  });
  const durationMs = elapsed();
  // `result` を受けた後の止まり方(終わりを待つ間の時間切れなど)は、結果のとおりに扱う。
  const outcome =
    ending.kind !== "decided" && seen.result !== undefined
      ? withRun(seen.result, seen, durationMs)
      : endedOutcome("claude", ending, {
          sessionId: seen.sessionId,
          rateLimit: seen.rateLimit,
          durationMs,
          timeoutMs: request.timeoutMs,
        });
  return audit === undefined
    ? outcome
    : { ...outcome, readAudit: audit.result() };
}

/** 1行を見た結果。`stop` は、ここで止めると決まったとき。`result` は、結果を受けたとき。 */
type Observation =
  { readonly stop: AgentOutcome } | { readonly result: ResultJudgement };

// 1行を見て、見たものを `seen` に書く。
function observe(
  seen: Observed,
  line: string,
  expected: ExpectedInit,
  elapsed: () => number,
  request: AgentRequest,
  clock: Clock,
): Observation | undefined {
  const event = parseStreamLine(line);
  if (event === undefined) return undefined;
  switch (event.type) {
    case "system": {
      seen.sessionId = event.session_id;
      // 食い違いで止める前に知らせる。止めた起動のセッションも、実行に残すため。
      request.onInit({
        sessionId: event.session_id,
        claudeCodeVersion: event.claude_code_version,
        model: event.model,
      });
      const mismatches = [
        ...initMismatches(toInitEvent(event), expected),
        ...guardMismatches(request, event.claude_code_version),
      ];
      if (mismatches.length === 0) return undefined;
      return {
        stop: {
          kind: "extension_mismatch",
          sessionId: seen.sessionId,
          mismatches,
          durationMs: elapsed(),
        },
      };
    }
    case "rate_limit_event": {
      const arrived = toRateLimit(event, clock.now());
      // 状態と解除の時刻は、いつも最新のイベントのもの。枠だけを、名前ごとに重ねる。
      const rateLimit = {
        ...arrived,
        windows: mergeUsageWindows(
          seen.rateLimit?.windows ?? [],
          arrived.windows,
          clock.now(),
        ),
      };
      seen.rateLimit = rateLimit;
      if (!isUsageLimited(rateLimit)) return undefined;
      return {
        stop: {
          kind: "usage_limited",
          sessionId: seen.sessionId,
          totalCostUsd: null,
          detail: usageLimitDetail(rateLimit),
          durationMs: elapsed(),
          rateLimit,
        },
      };
    }
    case "result":
      if (seen.sessionId === null) {
        return {
          stop: {
            kind: "extension_mismatch",
            sessionId: event.session_id,
            mismatches: ["missing system/init event"],
            durationMs: elapsed(),
          },
        };
      }
      seen.result = judgeResult(event);
      return { result: seen.result };
  }
}

function usageLimitDetail(rateLimit: RateLimitInfo): string {
  const reached = `usage limit reached (${rateLimit.status})`;
  return rateLimit.resetsAt === null
    ? reached
    : `${reached} until ${rateLimit.resetsAt.toISOString()}`;
}

// 結果に、動いた時間と最後の利用の上限の状態を足す。
function withRun(
  result: ResultJudgement,
  seen: Observed,
  durationMs: number,
): AgentOutcome {
  return { ...result, durationMs, rateLimit: seen.rateLimit };
}
