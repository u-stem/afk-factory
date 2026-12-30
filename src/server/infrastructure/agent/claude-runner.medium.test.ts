import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import type { AgentRequest } from "@/server/application/ports/agent-runner";
import type { ExpectedInit } from "@/server/domain/extension";
import { ON_MAC } from "@/server/domain/run-place";
import { createClaudeRunner } from "@/server/infrastructure/agent/claude-runner";
import type { ConfinedAgent } from "@/server/infrastructure/confinement/confinement";
import { readPid, waitForPid } from "@/server/infrastructure/process/pid-file";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { placeFakeSbx } from "@/server/infrastructure/sandbox/fake-sbx.test-support";

// 利用の枠を重ねるときの今の時刻。RATE_LIMIT の解除(Unix 秒 1_800_000_000)より前。
const NOW = new Date("2026-12-03T09:00:00.000Z");

// テストの上限。負荷が高くても、すぐ終わる偽の claude が間に合う長さにする。
const TIMEOUT_MS = 10_000;
// 時間切れを確かめるテストと、時間切れで終わらせるテストの上限。眠り続ける偽の claude は、これより十分長く眠る。
const SHORT_TIMEOUT_MS = 1000;

const EXPECTED: ExpectedInit = {
  tools: ["Task", "Bash", "Read"],
  disallowedTools: [],
  mcpServers: ["docs"],
  pluginName: "afk",
  skills: ["review"],
  agents: [],
  permissionMode: "bypassPermissions",
};

// 実物(claude 2.1.335)と同じ項目名の、最小のイベント。
const INIT = {
  type: "system",
  subtype: "init",
  session_id: "session-1",
  claude_code_version: "2.1.348",
  permissionMode: "bypassPermissions",
  tools: ["Task", "Bash", "Read"],
  mcp_servers: [{ name: "docs", status: "connected" }],
  plugins: [{ name: "afk", path: "/ext/plugin" }],
  skills: ["afk:review", "debug"],
  agents: ["Explore"],
};

const ASSISTANT = { type: "assistant", message: { content: [] } };

const RATE_LIMIT = {
  type: "rate_limit_event",
  rate_limit_info: {
    status: "allowed",
    resetsAt: 1_800_000_000,
    unifiedWindows: {
      five_hour: { utilization: 0.34, resetsAt: 1_800_000_000 },
    },
  },
};

const SUCCESS = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "Done.",
  total_cost_usd: 0.25,
  session_id: "session-1",
};

let folder: string;
let logFile: string;
let logged: string[];

beforeEach(() => {
  logged = [];
  folder = mkdtempSync(join(tmpdir(), "claude-runner-"));
  logFile = join(folder, "agent.log");
});

afterEach(() => {
  stopLeftover();
  rmSync(folder, { recursive: true, force: true });
});

// 偽の claude が `leftover` に書いた、背景のプロセスを止める。テストの実行の後に残さないため。
function stopLeftover(): void {
  // 書く途中で止まったファイルは、空か不完全なままになる。0 を渡すと自分のプロセスグループに届くので、pid と読めなければ何もしない。
  const pid = readPid(join(folder, "leftover"));
  if (pid === undefined) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if (!isNoSuchProcess(error)) throw error;
  }
}

function isNoSuchProcess(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ESRCH";
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (isNoSuchProcess(error)) return false;
    throw error;
  }
}

// プロセスが、最長 `waitMs` ミリ秒のうちに消えるかを返す。
// 止めた直後のプロセスは、親に回収されるまで(ゾンビの間)シグナル 0 に応えるので、少しの間だけ待つ。
async function disappearsWithin(pid: number, waitMs: number): Promise<boolean> {
  const giveUpAt = Date.now() + waitMs;
  while (isRunning(pid)) {
    if (Date.now() >= giveUpAt) return false;
    await Bun.sleep(10);
  }
  return true;
}

// ファイルの中身。ファイルがなければ、空の文字列。
async function textIfAny(path: string): Promise<string> {
  const file = Bun.file(path);
  return (await file.exists()) ? file.text() : "";
}

function lines(...events: readonly unknown[]): string {
  return events.map((event) => `${JSON.stringify(event)}\n`).join("");
}

// 一時フォルダに、`stream` を標準出力に出してから `after` を実行する偽の claude を置き、そのパスを返す。
// 自分の pid を `pid` に、受け取った引数を NUL 区切りで `args` に、環境変数を `env` に書く。本物の claude には触れない。
function fakeClaude(stream: string, after = ""): string {
  writeFileSync(join(folder, "stream"), stream);
  const path = join(folder, "claude");
  placeFakeCommand(
    path,
    [
      `echo $$ > "${folder}/pid"`,
      `printf '%s\\0' "$@" > "${folder}/args"`,
      `/usr/bin/env > "${folder}/env"`,
      `/bin/cat "${folder}/stream"`,
      after,
    ].join("\n"),
  );
  return path;
}

function request(overrides: Partial<AgentRequest> = {}): AgentRequest {
  return {
    cwd: folder,
    place: ON_MAC,
    prompt: "Implement #12",
    extensionDir: "/run/ext",
    audience: "work",
    expected: EXPECTED,
    model: null,
    effort: null,
    budgetUsd: 2.5,
    timeoutMs: TIMEOUT_MS,
    resumeSessionId: null,
    persistSession: true,
    jsonSchema: null,
    readOnly: false,
    logFile,
    launchLabel: null,
    launchKey: null,
    onInit: () => {},
    telemetry: null,
    signal: new AbortController().signal,
    ...overrides,
  };
}

function runner(
  command: string,
  registry = createProcessRegistry(),
  resultGraceMs?: number,
) {
  return createClaudeRunner({
    command,
    ...(resultGraceMs === undefined ? {} : { resultGraceMs }),
    loginDir: "/data/claude",
    emptyGhConfig: "/data/gh-empty",
    runsDir: "/data/runs",
    env: {
      PATH: "/usr/bin:/bin",
      HOME: "/home/me",
      GH_TOKEN: "secret",
      ANTHROPIC_API_KEY: "secret",
    },
    registry,
    clock: { now: () => NOW },
    log: (message) => {
      logged.push(message);
    },
  });
}

function writtenArgs(): string[] {
  return readFileSync(join(folder, "args"), "utf8").split("\0").slice(0, -1);
}

// 偽の claude のシェルが自分で足す変数。runner が渡したものではないので、比べない。
const SHELL_VARIABLES = new Set(["PWD", "SHLVL", "_"]);

function writtenEnv(): Record<string, string> {
  return Object.fromEntries(
    readFileSync(join(folder, "env"), "utf8")
      .trimEnd()
      .split("\n")
      .map((line) => {
        const equals = line.indexOf("=");
        return [line.slice(0, equals), line.slice(equals + 1)];
      })
      .filter(([name]) => !SHELL_VARIABLES.has(name ?? "")),
  );
}

describe("createClaudeRunner", () => {
  test("completes with the session, the cost and the text", async () => {
    const command = fakeClaude(lines(INIT, ASSISTANT, RATE_LIMIT, SUCCESS));

    const outcome = await runner(command).run(request());

    expect(outcome).toMatchObject({
      kind: "completed",
      sessionId: "session-1",
      totalCostUsd: 0.25,
      resultText: "Done.",
      structuredOutput: null,
    });
  });

  test("keeps the windows that a later rate limit event does not carry", async () => {
    const weeklyOnly = {
      type: "rate_limit_event",
      rate_limit_info: {
        status: "allowed",
        resetsAt: 1_800_500_000,
        rateLimitType: "seven_day",
        unifiedWindows: {
          seven_day: { utilization: 0.2, resetsAt: 1_800_500_000 },
        },
      },
    };
    const command = fakeClaude(lines(INIT, RATE_LIMIT, weeklyOnly, SUCCESS));

    const outcome = await runner(command).run(request());

    expect(outcome).toMatchObject({
      rateLimit: {
        limitType: "seven_day",
        windows: [
          { key: "five_hour", utilization: 0.34 },
          { key: "seven_day", utilization: 0.2 },
        ],
      },
    });
  });

  test("stamps the rate limit with the time that the line was received", async () => {
    const command = fakeClaude(lines(INIT, RATE_LIMIT, SUCCESS));

    const outcome = await runner(command).run(request());

    expect("rateLimit" in outcome && outcome.rateLimit?.observedAt).toEqual(
      NOW,
    );
  });

  test("returns the last rate limit", async () => {
    const command = fakeClaude(lines(INIT, RATE_LIMIT, SUCCESS));

    const outcome = await runner(command).run(request());

    expect("rateLimit" in outcome && outcome.rateLimit).toEqual(
      expect.objectContaining({
        status: "allowed",
        resetsAt: new Date(1_800_000_000_000),
        windows: [
          {
            key: "five_hour",
            utilization: 0.34,
            resetsAt: new Date(1_800_000_000_000),
          },
        ],
      }),
    );
  });

  test("reads the last line without a newline", async () => {
    const command = fakeClaude(`${lines(INIT)}${JSON.stringify(SUCCESS)}`);

    const outcome = await runner(command).run(request());

    expect(outcome.kind).toBe("completed");
  });

  test("reports the session before the run finishes", async () => {
    const { promise: initialized, resolve } = Promise.withResolvers<{
      readonly sessionId: string;
    }>();
    const command = fakeClaude(lines(INIT), "exec sleep 5");
    const pending = runner(command).run(
      request({ onInit: resolve, timeoutMs: SHORT_TIMEOUT_MS }),
    );

    const { sessionId } = await initialized;
    const stillRunning = await Promise.race([
      pending,
      Promise.resolve("still running"),
    ]);
    // 時間切れで終わらせてから、確かめる。
    await pending;

    expect([sessionId, stillRunning]).toEqual(["session-1", "still running"]);
  });

  test("reports the session of a run stopped by a difference in the extensions", async () => {
    const seen: string[] = [];
    const init = { ...INIT, tools: ["Bash"] };
    const command = fakeClaude(lines(init, SUCCESS));

    await runner(command).run(
      request({ onInit: ({ sessionId }) => seen.push(sessionId) }),
    );

    expect(seen).toEqual(["session-1"]);
  });

  test("reports the version of Claude Code with the session", async () => {
    const seen: (string | null)[] = [];
    const command = fakeClaude(lines(INIT, SUCCESS));

    await runner(command).run(
      request({
        onInit: ({ claudeCodeVersion }) => seen.push(claudeCodeVersion),
      }),
    );

    expect(seen).toEqual(["2.1.348"]);
  });

  test("reports no version when the init event does not carry one", async () => {
    const seen: (string | null)[] = [];
    const { claude_code_version: _version, ...init } = INIT;
    const command = fakeClaude(lines(init, SUCCESS));

    await runner(command).run(
      request({
        onInit: ({ claudeCodeVersion }) => seen.push(claudeCodeVersion),
      }),
    );

    expect(seen).toEqual([null]);
  });

  test("reports the model of the init event with the session", async () => {
    const seen: (string | null)[] = [];
    const command = fakeClaude(
      lines({ ...INIT, model: "claude-haiku-5-5" }, SUCCESS),
    );

    await runner(command).run(
      request({ onInit: ({ model }) => seen.push(model) }),
    );

    expect(seen).toEqual(["claude-haiku-5-5"]);
  });

  test("reports no model when the init event does not carry one", async () => {
    const seen: (string | null)[] = [];
    const command = fakeClaude(lines(INIT, SUCCESS));

    await runner(command).run(
      request({ onInit: ({ model }) => seen.push(model) }),
    );

    expect(seen).toEqual([null]);
  });

  test("returns the models that the launch called, read from modelUsage", async () => {
    const command = fakeClaude(
      lines(INIT, {
        ...SUCCESS,
        modelUsage: {
          "claude-sonnet-5-5": { costUSD: 0.1 },
          "claude-haiku-5-5": {
            costUSD: 0.01,
            canonicalModel: "claude-haiku-5-5",
          },
        },
      }),
    );

    const outcome = await runner(command).run(request());

    expect(outcome).toMatchObject({ usedModels: ["claude-haiku-5-5"] });
  });

  test("returns unknown models when modelUsage is missing", async () => {
    const command = fakeClaude(lines(INIT, SUCCESS));

    const outcome = await runner(command).run(request());

    expect(outcome).toMatchObject({ usedModels: null });
  });

  test("lets the error of the callback out of the run", async () => {
    const command = fakeClaude(lines(INIT, SUCCESS));

    const run = runner(command).run(
      request({
        onInit: () => {
          throw new Error("database is locked");
        },
      }),
    );

    expect(await run.catch((error: unknown) => error)).toEqual(
      new Error("database is locked"),
    );
  });

  test("appends every line to the log", async () => {
    const stream = lines(INIT, ASSISTANT, SUCCESS);
    const command = fakeClaude(stream);
    writeFileSync(logFile, "earlier\n");

    await runner(command).run(request());

    expect(readFileSync(logFile, "utf8")).toBe(`earlier\n${stream}`);
  });

  test("leaves the bytes of an image that the agent opened out of the log", async () => {
    const opened = {
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "t1",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: "image/png",
                  data: "QUZLSU1BR0U=",
                },
              },
            ],
          },
        ],
      },
    };
    const command = fakeClaude(lines(INIT, opened, SUCCESS));

    await runner(command).run(request());

    const log = readFileSync(logFile, "utf8");
    expect(log).toContain("image/png");
    expect(log).not.toContain("QUZLSU1BR0U=");
  });

  describe("the launch marker", () => {
    const MARKER = JSON.stringify({
      type: "afk_factory_launch",
      phase: "fixing",
      at: NOW.toISOString(),
    });

    test("is the first line of the launch, before the lines of the agent", async () => {
      const stream = lines(INIT, ASSISTANT, SUCCESS);
      const command = fakeClaude(stream);
      writeFileSync(logFile, "earlier\n");

      await runner(command).run(request({ launchLabel: "fixing" }));

      expect(readFileSync(logFile, "utf8")).toBe(
        `earlier\n${MARKER}\n${stream}`,
      );
    });

    test("is written even when the agent cannot start", async () => {
      await runner(join(folder, "missing")).run(
        request({ launchLabel: "fixing" }),
      );

      expect(readFileSync(logFile, "utf8")).toBe(`${MARKER}\n`);
    });

    test("names the launch that writes the replies, which is no phase", async () => {
      const command = fakeClaude(lines(INIT, ASSISTANT, SUCCESS));

      await runner(command).run(request({ launchLabel: "replying" }));

      expect(readFileSync(logFile, "utf8").split("\n")[0]).toBe(
        JSON.stringify({
          type: "afk_factory_launch",
          phase: "replying",
          at: NOW.toISOString(),
        }),
      );
    });

    test("carries the launch key", async () => {
      const key = "00000000-0000-4000-8000-000000000001";
      const command = fakeClaude(lines(INIT, ASSISTANT, SUCCESS));

      await runner(command).run(
        request({ launchLabel: "fixing", launchKey: key }),
      );

      expect(readFileSync(logFile, "utf8").split("\n")[0]).toBe(
        JSON.stringify({
          type: "afk_factory_launch",
          phase: "fixing",
          at: NOW.toISOString(),
          key,
        }),
      );
    });

    test("is not written when there is no label", async () => {
      const stream = lines(INIT, ASSISTANT, SUCCESS);
      const command = fakeClaude(stream);

      await runner(command).run(request({ launchLabel: null }));

      expect(readFileSync(logFile, "utf8")).toBe(stream);
    });

    test("does not reach the read audit of a read-only launch", async () => {
      const command = fakeClaude(lines(INIT, SUCCESS));

      const outcome = await runner(command).run(
        request({ launchLabel: "implementing", readOnly: true }),
      );

      expect(outcome).toMatchObject({ readAudit: { unknown: 0 } });
    });
  });

  test("reports the extensions that differ", async () => {
    const init = {
      ...INIT,
      mcp_servers: [{ name: "docs" }, { name: "gmail" }],
    };
    const command = fakeClaude(lines(init, SUCCESS));

    const outcome = await runner(command).run(request());

    expect(outcome).toMatchObject({
      kind: "extension_mismatch",
      sessionId: "session-1",
      mismatches: ["unexpected mcp server: gmail"],
    });
  });

  test("accepts the structured output tool when a schema is given", async () => {
    const init = { ...INIT, tools: [...INIT.tools, "StructuredOutput"] };
    const command = fakeClaude(lines(init, SUCCESS));

    const outcome = await runner(command).run(
      request({ jsonSchema: '{"type":"object"}' }),
    );

    expect(outcome.kind).toBe("completed");
  });

  test("reports the structured output tool when no schema is given", async () => {
    const init = { ...INIT, tools: [...INIT.tools, "StructuredOutput"] };
    const command = fakeClaude(lines(init, SUCCESS));

    const outcome = await runner(command).run(request());

    expect(outcome).toMatchObject({
      kind: "extension_mismatch",
      mismatches: ["unexpected tool: StructuredOutput"],
    });
  });

  test("does not pass the structured output tool to --tools", async () => {
    const init = { ...INIT, tools: ["StructuredOutput"] };
    const command = fakeClaude(lines(init, SUCCESS));

    await runner(command).run(
      request({
        expected: { ...EXPECTED, tools: [] },
        jsonSchema: '{"type":"object"}',
      }),
    );

    expect(writtenArgs().slice(9, 11)).toEqual(["--tools", ""]);
  });

  test("stops the agent when the extensions differ", async () => {
    const init = { ...INIT, tools: ["Bash"] };
    // exec にして、止めたシェルの代わりに sleep が残らないようにする。
    // 自分で終わっても、時間切れでも、pid は消える。止めなければ、テストの上限を超えて落ちるよう、どちらも長くする。
    const command = fakeClaude(lines(init), "exec sleep 60");

    await runner(command).run(request({ timeoutMs: 60_000 }));
    const pid = await waitForPid(join(folder, "pid"));

    expect(await disappearsWithin(pid, 3000)).toBe(true);
  });

  test("does not log the lines after it decides to stop", async () => {
    const init = { ...INIT, tools: ["Bash"] };
    const command = fakeClaude(lines(init, ASSISTANT, SUCCESS));

    await runner(command).run(request());

    expect(readFileSync(logFile, "utf8")).toBe(lines(init));
  });

  test("reports a result that comes without the init event", async () => {
    const command = fakeClaude(lines(SUCCESS));

    const outcome = await runner(command).run(request());

    expect(outcome).toMatchObject({
      kind: "extension_mismatch",
      mismatches: ["missing system/init event"],
    });
  });

  test("stops when the usage limit is reached", async () => {
    const rejected = {
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected", resetsAt: 1_800_000_000 },
    };
    const command = fakeClaude(lines(INIT, rejected), "exec sleep 5");

    const outcome = await runner(command).run(request());

    expect(outcome).toMatchObject({
      kind: "usage_limited",
      sessionId: "session-1",
      detail: "usage limit reached (rejected) until 2027-01-15T08:00:00.000Z",
    });
  });

  test("reports the usage limit without a reset time", async () => {
    const rejected = {
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected" },
    };
    const command = fakeClaude(lines(INIT, rejected), "exec sleep 5");

    const outcome = await runner(command).run(request());

    expect(outcome).toMatchObject({
      kind: "usage_limited",
      detail: "usage limit reached (rejected)",
    });
  });

  test("keeps running and records a usage warning", async () => {
    const warning = {
      type: "rate_limit_event",
      rate_limit_info: { status: "allowed_warning", resetsAt: 1_800_000_000 },
    };
    const command = fakeClaude(lines(INIT, warning, SUCCESS));

    const outcome = await runner(command).run(request());

    expect(outcome).toMatchObject({
      kind: "completed",
      rateLimit: { status: "allowed_warning" },
    });
  });

  test("reports the exceeded budget", async () => {
    const exceeded = {
      ...SUCCESS,
      subtype: "error_max_budget_usd",
      is_error: true,
      result: undefined,
      total_cost_usd: 2.6,
      errors: ["Reached the maximum budget"],
    };
    const command = fakeClaude(lines(INIT, exceeded));

    const outcome = await runner(command).run(request());

    expect(outcome).toMatchObject({
      kind: "budget_exceeded",
      totalCostUsd: 2.6,
      detail: "Reached the maximum budget",
    });
  });

  test("times out when the agent keeps running", async () => {
    const command = fakeClaude(lines(INIT), "exec sleep 5");

    const outcome = await runner(command).run(
      request({ timeoutMs: SHORT_TIMEOUT_MS }),
    );

    expect(outcome).toMatchObject({
      kind: "timed_out",
      sessionId: "session-1",
      totalCostUsd: null,
      detail: `claude did not finish within ${SHORT_TIMEOUT_MS} ms`,
    });
  });

  test("keeps the result when the agent does not exit after it", async () => {
    // 自分で終わっても、`result` の後の打ち切り(既定は10秒)でも、同じ結果になる。
    // 時間切れで止まらなければ、テストの上限を超えて落ちるよう、どちらも60秒にする。
    const command = fakeClaude(lines(INIT, SUCCESS), "exec sleep 60");

    const outcome = await runner(command, createProcessRegistry(), 60_000).run(
      request({ timeoutMs: SHORT_TIMEOUT_MS }),
    );

    expect(outcome.kind).toBe("completed");
  });

  test("returns the result soon when the agent does not exit after it", async () => {
    // 渡した短い時間で打ち切らなければ、既定の打ち切り(10秒)か、claude の終わり(60秒)まで返らない。
    // どちらでもこのテストが落ちるよう、テストの上限を、既定の打ち切りより短く決める。
    const command = fakeClaude(lines(INIT, SUCCESS), "exec sleep 60");

    const outcome = await runner(command, createProcessRegistry(), 100).run(
      request({ timeoutMs: 60_000 }),
    );

    expect(outcome.kind).toBe("completed");
  }, 8000);

  test("stops the processes the agent left behind", async () => {
    // 背景の sleep は、標準出力を持ったまま60秒眠る。
    // 終わった後に残った子孫を止めなければ、出力を読み終わらない。
    // `result` の後の打ち切り(既定は10秒)でも止まるので、それも60秒に延ばし、テストの上限を超えて落ちるようにする。
    const command = fakeClaude(
      lines(INIT, SUCCESS),
      `sleep 60 &\necho $! > "${folder}/leftover"`,
    );

    await runner(command, createProcessRegistry(), 60_000).run(
      request({ timeoutMs: 60_000 }),
    );
    const leftover = await waitForPid(join(folder, "leftover"));

    expect(await disappearsWithin(leftover, 3000)).toBe(true);
  });

  test("reports an agent that exits without a result", async () => {
    const command = fakeClaude(lines(INIT), "echo 'bad flag' >&2\nexit 2");

    const outcome = await runner(command).run(request());

    expect(outcome).toMatchObject({
      kind: "error",
      sessionId: "session-1",
      detail: "claude exited with code 2 without a result\nbad flag",
    });
  });

  test("starts the agent at a lower priority than the server", async () => {
    // テストを流すプロセス自身が、既に下げられていることがある。nice の値は 20 で頭打ちになる。
    const own = Number(
      Bun.spawnSync([
        "/bin/ps",
        "-o",
        "nice=",
        "-p",
        String(process.pid),
      ]).stdout.toString(),
    );
    const command = fakeClaude(
      lines(INIT, ASSISTANT, SUCCESS),
      `/bin/ps -o nice= -p $$ > "${folder}/nice"`,
    );

    await runner(command).run(request());

    expect(Number(readFileSync(join(folder, "nice"), "utf8"))).toBe(
      Math.min(own + 10, 20),
    );
  });

  describe("finds the command", () => {
    function runnerWith(
      command: string,
      env: Readonly<Record<string, string>>,
    ) {
      return createClaudeRunner({
        command,
        loginDir: "/data/claude",
        emptyGhConfig: "/data/gh-empty",
        runsDir: "/data/runs",
        env,
        clock: { now: () => NOW },
        log: () => {},
      });
    }

    test("by name in the path of the agent", async () => {
      fakeClaude(
        lines(INIT, ASSISTANT, SUCCESS),
        `printf '%s' "$0" > "${folder}/started"`,
      );

      const outcome = await runnerWith("claude", {
        PATH: `${folder}:/usr/bin:/bin`,
      }).run(request());

      expect(outcome).toMatchObject({ kind: "completed" });
      expect(readFileSync(join(folder, "started"), "utf8")).toBe(
        join(folder, "claude"),
      );
    });

    test("by its path when the server has no path", async () => {
      const command = fakeClaude(lines(INIT, ASSISTANT, SUCCESS));

      const outcome = await runnerWith(command, {}).run(request());

      expect(outcome).toMatchObject({ kind: "completed" });
    });
  });

  test("reports an agent that cannot start", async () => {
    const outcome = await runner(join(folder, "missing")).run(request());

    expect(outcome).toMatchObject({
      kind: "error",
      detail: `claude could not start: ${join(folder, "missing")}`,
    });
  });

  test("reports an agent whose working folder does not exist", async () => {
    const command = fakeClaude(lines(INIT, ASSISTANT, SUCCESS));

    const outcome = await runner(command).run(
      request({ cwd: join(folder, "missing") }),
    );

    expect(outcome).toMatchObject({
      kind: "error",
      detail: `claude could not start: ${command}`,
    });
  });

  test("reports an agent stopped by the registry", async () => {
    const registry = createProcessRegistry();
    const command = fakeClaude(lines(INIT), "exec sleep 5");

    const pending = runner(command, registry).run(
      request({ timeoutMs: 10_000 }),
    );
    registry.stopAll();

    expect(await pending).toMatchObject({
      kind: "error",
      detail: "claude was stopped before it finished",
    });
  });

  test("counts a running agent as active work in the registry", async () => {
    const registry = createProcessRegistry();
    const command = fakeClaude(lines(INIT, SUCCESS));
    let during = -1;

    await runner(command, registry).run(
      request({
        onInit: () => {
          during = registry.activeCount();
        },
      }),
    );

    expect(during).toBe(1);
  });

  test("counts no agent in the registry once the agent finished", async () => {
    const registry = createProcessRegistry();
    const command = fakeClaude(lines(INIT, SUCCESS));

    await runner(command, registry).run(request());

    expect(registry.activeCount()).toBe(0);
  });

  test("stops the agent when the signal is aborted", async () => {
    const command = fakeClaude(lines(INIT), "exec sleep 5");
    const controller = new AbortController();

    const outcome = await runner(command).run(
      request({ signal: controller.signal, onInit: () => controller.abort() }),
    );

    expect(outcome).toMatchObject({
      kind: "error",
      detail: "claude was stopped before it finished",
    });
  });

  test("stops at once when the signal was aborted before the start", async () => {
    // 自分で終わった claude も `error` になる。止めなければ `timed_out` になるよう、時間切れより長く眠る。
    const command = fakeClaude(lines(INIT), "exec sleep 60");
    const controller = new AbortController();
    controller.abort();

    const outcome = await runner(command).run(
      request({ signal: controller.signal }),
    );

    expect(outcome.kind).toBe("error");
  });

  test("passes the launch flags and puts the prompt after --", async () => {
    const command = fakeClaude(lines(INIT, SUCCESS));

    await runner(command).run(
      request({
        resumeSessionId: "session-0",
        jsonSchema: '{"type":"object"}',
      }),
    );

    expect(writtenArgs()).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--setting-sources",
      "",
      "--permission-mode",
      "bypassPermissions",
      "--strict-mcp-config",
      "--tools",
      "Task,Bash,Read",
      "--append-system-prompt-file",
      "/run/ext/instructions.md",
      "--settings",
      "/run/ext/settings.json",
      "--mcp-config",
      "/run/ext/mcp.json",
      "--plugin-dir",
      "/run/ext/plugin",
      "--max-budget-usd",
      "2.5",
      "--resume",
      "session-0",
      "--json-schema",
      '{"type":"object"}',
      "--",
      "Implement #12",
    ]);
  });

  test.each([
    ["read", "/run/ext/instructions.read.md"],
    ["github", "/run/ext/instructions.github.md"],
    ["work", "/run/ext/instructions.md"],
  ] as const)(
    "passes the instructions written for the audience (%s)",
    async (audience, file) => {
      const command = fakeClaude(lines(INIT, SUCCESS));

      await runner(command).run(request({ audience }));

      const args = writtenArgs();
      expect(args[args.indexOf("--append-system-prompt-file") + 1]).toBe(file);
    },
  );

  describe("with deny rules to pass as launch arguments", () => {
    const denying = {
      ...EXPECTED,
      disallowedTools: ["Bash(git push:*)", "Bash(gh:*)"],
    };

    test("passes each rule as its own value of --disallowedTools after --tools", async () => {
      const command = fakeClaude(lines(INIT, SUCCESS));

      await runner(command).run(request({ expected: denying }));

      expect(writtenArgs().slice(9, 15)).toEqual([
        "--tools",
        "Task,Bash,Read",
        "--disallowedTools",
        "Bash(git push:*)",
        "Bash(gh:*)",
        "--append-system-prompt-file",
      ]);
    });

    test("keeps the prompt after -- in the exact argument list", async () => {
      const command = fakeClaude(lines(INIT, SUCCESS));

      await runner(command).run(request({ expected: denying }));

      expect(writtenArgs()).toEqual([
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--setting-sources",
        "",
        "--permission-mode",
        "bypassPermissions",
        "--strict-mcp-config",
        "--tools",
        "Task,Bash,Read",
        "--disallowedTools",
        "Bash(git push:*)",
        "Bash(gh:*)",
        "--append-system-prompt-file",
        "/run/ext/instructions.md",
        "--settings",
        "/run/ext/settings.json",
        "--mcp-config",
        "/run/ext/mcp.json",
        "--plugin-dir",
        "/run/ext/plugin",
        "--max-budget-usd",
        "2.5",
        "--",
        "Implement #12",
      ]);
    });

    test("keeps the exact argument list with --resume and --json-schema", async () => {
      const command = fakeClaude(lines(INIT, SUCCESS));

      await runner(command).run(
        request({
          expected: denying,
          resumeSessionId: "session-0",
          jsonSchema: '{"type":"object"}',
        }),
      );

      expect(writtenArgs()).toEqual([
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--setting-sources",
        "",
        "--permission-mode",
        "bypassPermissions",
        "--strict-mcp-config",
        "--tools",
        "Task,Bash,Read",
        "--disallowedTools",
        "Bash(git push:*)",
        "Bash(gh:*)",
        "--append-system-prompt-file",
        "/run/ext/instructions.md",
        "--settings",
        "/run/ext/settings.json",
        "--mcp-config",
        "/run/ext/mcp.json",
        "--plugin-dir",
        "/run/ext/plugin",
        "--max-budget-usd",
        "2.5",
        "--resume",
        "session-0",
        "--json-schema",
        '{"type":"object"}',
        "--",
        "Implement #12",
      ]);
    });

    test("gives a session without tools the settings file that turns the hooks off, and no MCP config", async () => {
      const command = fakeClaude(lines({ ...INIT, tools: [] }, SUCCESS));

      await runner(command).run(
        request({
          expected: { ...denying, tools: [] },
          jsonSchema: '{"type":"object"}',
        }),
      );

      expect(writtenArgs()).toEqual([
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--setting-sources",
        "",
        "--permission-mode",
        "bypassPermissions",
        "--strict-mcp-config",
        "--tools",
        "",
        "--disallowedTools",
        "Bash(git push:*)",
        "Bash(gh:*)",
        "--append-system-prompt-file",
        "/run/ext/instructions.md",
        "--settings",
        "/run/ext/settings.no-hooks.json",
        "--plugin-dir",
        "/run/ext/plugin",
        "--max-budget-usd",
        "2.5",
        "--json-schema",
        '{"type":"object"}',
        "--",
        "Implement #12",
      ]);
    });

    test("gives a read-only session the MCP config of the GitHub-reading server and the settings file without hooks", async () => {
      const command = fakeClaude(
        lines({ ...INIT, tools: ["Read", "Grep", "Glob"] }, SUCCESS),
      );

      await runner(command).run(
        request({
          expected: { ...EXPECTED, tools: ["Read", "Grep", "Glob"] },
          readOnly: true,
        }),
      );

      const args = writtenArgs();
      expect([
        args[args.indexOf("--tools") + 1],
        args[args.indexOf("--settings") + 1],
        args[args.indexOf("--mcp-config") + 1],
      ]).toEqual([
        "Read,Grep,Glob",
        "/run/ext/settings.no-hooks.json",
        "/run/ext/mcp.read-only.json",
      ]);
    });

    test("gives a read-only session that expects no MCP server no MCP config at all", async () => {
      const command = fakeClaude(
        lines({ ...INIT, tools: ["Read", "Grep", "Glob"] }, SUCCESS),
      );

      await runner(command).run(
        request({
          expected: {
            ...EXPECTED,
            tools: ["Read", "Grep", "Glob"],
            mcpServers: [],
          },
          readOnly: true,
        }),
      );

      expect(writtenArgs()).not.toContain("--mcp-config");
    });

    test("still refuses every MCP server for a read-only session that expects none", async () => {
      const command = fakeClaude(
        lines({ ...INIT, tools: ["Read", "Grep", "Glob"] }, SUCCESS),
      );

      await runner(command).run(
        request({
          expected: {
            ...EXPECTED,
            tools: ["Read", "Grep", "Glob"],
            mcpServers: [],
          },
          readOnly: true,
        }),
      );

      expect(writtenArgs()).toContain("--strict-mcp-config");
    });

    test("gives a session with tools the settings file that keeps the hooks", async () => {
      const command = fakeClaude(lines(INIT, SUCCESS));

      await runner(command).run(request({ expected: denying }));

      expect(writtenArgs()).toContain("/run/ext/settings.json");
    });

    test("gives a session with tools that may not call them the settings file with the deny hook", async () => {
      const command = fakeClaude(lines(INIT, SUCCESS));

      await runner(command).run(request({ denyToolCalls: true }));

      const args = writtenArgs();
      expect(args[args.indexOf("--settings") + 1]).toBe(
        "/run/ext/settings.deny-tools.json",
      );
    });

    test("keeps every other argument of a session with tools when its calls are denied", async () => {
      const command = fakeClaude(lines(INIT, SUCCESS));
      const withoutDeny = { expected: denying, model: "sonnet" } as const;
      await runner(command).run(request(withoutDeny));
      const before = writtenArgs();

      await runner(command).run(
        request({ ...withoutDeny, denyToolCalls: true }),
      );

      expect(
        writtenArgs().map((arg) =>
          arg === "/run/ext/settings.deny-tools.json"
            ? "/run/ext/settings.json"
            : arg,
        ),
      ).toEqual(before);
    });

    test("changes only the settings file of a read-only session when its calls are denied", async () => {
      const command = fakeClaude(lines(INIT, SUCCESS));
      await runner(command).run(request({ readOnly: true }));
      const before = writtenArgs();

      await runner(command).run(
        request({ readOnly: true, denyToolCalls: true }),
      );

      expect(writtenArgs()).toEqual(
        before.map((arg) =>
          arg === "/run/ext/settings.no-hooks.json"
            ? "/run/ext/settings.deny-tools.json"
            : arg,
        ),
      );
    });

    test("changes only the settings file of a read-only session when it has the tools of the work", async () => {
      const command = fakeClaude(
        lines({ ...INIT, claude_code_version: "2.1.354" }, SUCCESS),
      );
      await runner(command).run(request({ readOnly: true }));
      const before = writtenArgs();

      await runner(command).run(
        request({ readOnly: true, sharesWorkTools: true }),
      );

      expect(writtenArgs()).toEqual(
        before.map((arg) =>
          arg === "/run/ext/settings.no-hooks.json"
            ? "/run/ext/settings.read-guard.json"
            : arg,
        ),
      );
    });

    test("gives a session with the tools of the work the settings file with the deny hook when its calls are denied", async () => {
      const command = fakeClaude(lines(INIT, SUCCESS));

      await runner(command).run(
        request({ readOnly: true, sharesWorkTools: true, denyToolCalls: true }),
      );

      expect(writtenArgs()).toContain("/run/ext/settings.deny-tools.json");
    });

    test("gives a session without tools the settings file without hooks even when its calls are denied", async () => {
      const command = fakeClaude(lines({ ...INIT, tools: [] }, SUCCESS));

      await runner(command).run(
        request({
          expected: { ...EXPECTED, tools: [] },
          denyToolCalls: true,
        }),
      );

      expect(writtenArgs()).toContain("/run/ext/settings.no-hooks.json");
    });

    test("leaves out --disallowedTools when there are no rules", async () => {
      const command = fakeClaude(lines(INIT, SUCCESS));

      await runner(command).run(request());

      expect(writtenArgs()).not.toContain("--disallowedTools");
    });
  });

  test("turns off every built-in tool when none are expected", async () => {
    const command = fakeClaude(lines({ ...INIT, tools: [] }, SUCCESS));

    await runner(command).run(
      request({ expected: { ...EXPECTED, tools: [] } }),
    );

    expect(writtenArgs().slice(9, 11)).toEqual(["--tools", ""]);
  });

  test("leaves the session on disk by default", async () => {
    const command = fakeClaude(lines(INIT, SUCCESS));

    await runner(command).run(request());

    expect(writtenArgs()).not.toContain("--no-session-persistence");
  });

  test("asks claude not to save the session when the launch is never resumed", async () => {
    const command = fakeClaude(lines(INIT, SUCCESS));

    await runner(command).run(request({ persistSession: false }));

    expect(writtenArgs()).toContain("--no-session-persistence");
  });

  test("puts --no-session-persistence before the prompt", async () => {
    const command = fakeClaude(lines(INIT, SUCCESS));

    await runner(command).run(request({ persistSession: false }));

    expect(writtenArgs().slice(-5)).toEqual([
      "--max-budget-usd",
      "2.5",
      "--no-session-persistence",
      "--",
      "Implement #12",
    ]);
  });

  describe("with a model and an effort", () => {
    test("passes --model right after the budget", async () => {
      const command = fakeClaude(lines(INIT, SUCCESS));

      await runner(command).run(request({ model: "haiku" }));

      expect(writtenArgs().slice(-6)).toEqual([
        "--max-budget-usd",
        "2.5",
        "--model",
        "haiku",
        "--",
        "Implement #12",
      ]);
    });

    test("passes --effort right after the budget", async () => {
      const command = fakeClaude(lines(INIT, SUCCESS));

      await runner(command).run(request({ effort: "xhigh" }));

      expect(writtenArgs().slice(-6)).toEqual([
        "--max-budget-usd",
        "2.5",
        "--effort",
        "xhigh",
        "--",
        "Implement #12",
      ]);
    });

    test("passes both before --resume and --json-schema", async () => {
      const command = fakeClaude(lines(INIT, SUCCESS));

      await runner(command).run(
        request({
          model: "opus",
          effort: "low",
          resumeSessionId: "session-0",
          jsonSchema: "{}",
        }),
      );

      expect(writtenArgs().slice(-12, -2)).toEqual([
        "--max-budget-usd",
        "2.5",
        "--model",
        "opus",
        "--effort",
        "low",
        "--resume",
        "session-0",
        "--json-schema",
        "{}",
      ]);
    });
  });

  test("leaves out --resume and --json-schema when not given", async () => {
    const command = fakeClaude(lines(INIT, SUCCESS));

    await runner(command).run(request());

    expect(writtenArgs().slice(-4)).toEqual([
      "--max-budget-usd",
      "2.5",
      "--",
      "Implement #12",
    ]);
  });

  test("gives the agent only the allowed environment", async () => {
    const command = fakeClaude(lines(INIT, SUCCESS));

    await runner(command).run(request());

    expect(writtenEnv()).toEqual({
      PATH: "/usr/bin:/bin",
      HOME: "/home/me",
      CLAUDE_CONFIG_DIR: "/data/claude",
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
      CLAUDE_CODE_DISABLE_FILE_MENTIONS: "1",
      FORCE_PROMPT_CACHING_5M: "1",
      DISABLE_TELEMETRY: "1",
      DISABLE_ERROR_REPORTING: "1",
      BASH_DEFAULT_TIMEOUT_MS: "600000",
      BASH_MAX_TIMEOUT_MS: "1800000",
      GIT_TERMINAL_PROMPT: "0",
      GH_CONFIG_DIR: "/data/gh-empty",
      GIT_CONFIG_COUNT: "4",
      GIT_CONFIG_KEY_0: "credential.helper",
      GIT_CONFIG_VALUE_0: "",
      GIT_CONFIG_KEY_1: "core.hooksPath",
      GIT_CONFIG_VALUE_1: "/dev/null",
      GIT_CONFIG_KEY_2: "gc.auto",
      GIT_CONFIG_VALUE_2: "0",
      GIT_CONFIG_KEY_3: "maintenance.auto",
      GIT_CONFIG_VALUE_3: "false",
      MISE_TRUSTED_CONFIG_PATHS: "/data/runs",
      CLAUDE_CODE_SHELL: "/bin/zsh",
      SHELL: "/bin/zsh",
      CLAUDE_ENV_FILE: "/run/ext/shell-env.sh",
    });
  });

  test.each<[string, Partial<AgentRequest>]>([
    ["only reads", { readOnly: true }],
    [
      "only reads and has every tool call refused",
      { readOnly: true, denyToolCalls: true },
    ],
    ["has no tools", { expected: { ...EXPECTED, tools: [], mcpServers: [] } }],
  ])(
    "keeps mise from reading the folder of a launch that %s",
    async (_, over) => {
      const command = fakeClaude(lines(INIT, SUCCESS));

      await runner(command).run(request(over));

      const { MISE_TRUSTED_CONFIG_PATHS, MISE_IGNORED_CONFIG_PATHS } =
        writtenEnv();
      expect([MISE_TRUSTED_CONFIG_PATHS, MISE_IGNORED_CONFIG_PATHS]).toEqual([
        undefined,
        "/data/runs",
      ]);
    },
  );

  test("trusts the mise config of the folder when it continues the work with every tool call refused", async () => {
    const command = fakeClaude(lines(INIT, SUCCESS));

    await runner(command).run(request({ denyToolCalls: true }));

    expect(writtenEnv()["MISE_TRUSTED_CONFIG_PATHS"]).toBe("/data/runs");
  });

  test("points the shell file at the folder of the extension of the request", async () => {
    const command = fakeClaude(lines(INIT, SUCCESS));

    await runner(command).run(request({ extensionDir: "/other/ext" }));

    expect(writtenEnv()["CLAUDE_ENV_FILE"]).toBe("/other/ext/shell-env.sh");
  });
});

describe("the telemetry of createClaudeRunner", () => {
  test("adds the five variables that send the logs when the request has a target", async () => {
    const command = fakeClaude(lines(INIT, SUCCESS));

    await runner(command).run(
      request({
        telemetry: {
          endpoint: "http://127.0.0.1:23500/agent-telemetry",
          token: "launch-token-1",
        },
      }),
    );

    expect(
      Object.fromEntries(
        Object.entries(writtenEnv()).filter(
          ([name]) =>
            name.startsWith("OTEL_") || name === "CLAUDE_CODE_ENABLE_TELEMETRY",
        ),
      ),
    ).toEqual({
      CLAUDE_CODE_ENABLE_TELEMETRY: "1",
      OTEL_LOGS_EXPORTER: "otlp",
      OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT:
        "http://127.0.0.1:23500/agent-telemetry",
      OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Bearer launch-token-1",
    });
  });

  test("keeps the rest of the environment as it is when the request has a target", async () => {
    const command = fakeClaude(lines(INIT, SUCCESS));

    await runner(command).run(
      request({
        telemetry: {
          endpoint: "http://127.0.0.1:23500/agent-telemetry",
          token: "launch-token-1",
        },
      }),
    );

    expect(Object.keys(writtenEnv()).sort()).toEqual(
      [
        "PATH",
        "HOME",
        "CLAUDE_CONFIG_DIR",
        "CLAUDE_CODE_DISABLE_CLAUDE_MDS",
        "CLAUDE_CODE_DISABLE_AUTO_MEMORY",
        "CLAUDE_CODE_DISABLE_BACKGROUND_TASKS",
        "CLAUDE_CODE_DISABLE_FILE_MENTIONS",
        "FORCE_PROMPT_CACHING_5M",
        "DISABLE_TELEMETRY",
        "DISABLE_ERROR_REPORTING",
        "BASH_DEFAULT_TIMEOUT_MS",
        "BASH_MAX_TIMEOUT_MS",
        "GIT_TERMINAL_PROMPT",
        "GH_CONFIG_DIR",
        "GIT_CONFIG_COUNT",
        "GIT_CONFIG_KEY_0",
        "GIT_CONFIG_VALUE_0",
        "GIT_CONFIG_KEY_1",
        "GIT_CONFIG_VALUE_1",
        "GIT_CONFIG_KEY_2",
        "GIT_CONFIG_VALUE_2",
        "GIT_CONFIG_KEY_3",
        "GIT_CONFIG_VALUE_3",
        "MISE_TRUSTED_CONFIG_PATHS",
        "CLAUDE_CODE_SHELL",
        "SHELL",
        "CLAUDE_ENV_FILE",
        "CLAUDE_CODE_ENABLE_TELEMETRY",
        "OTEL_LOGS_EXPORTER",
        "OTEL_EXPORTER_OTLP_PROTOCOL",
        "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
        "OTEL_EXPORTER_OTLP_HEADERS",
      ].sort(),
    );
  });
});

// 読む道具を呼ぶ、assistant のイベント。
function toolUse(name: string, input: unknown, id = "toolu_1") {
  return {
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name, input }] },
  };
}

// 道具の結果を返す、user のイベント。
function toolResult(id = "toolu_1", item: object = {}) {
  return {
    type: "user",
    message: {
      content: [
        { type: "tool_result", tool_use_id: id, content: "ok", ...item },
      ],
    },
  };
}

describe("createClaudeRunner guarding a read that has the tools of the work", () => {
  const GUARDED = { readOnly: true, sharesWorkTools: true } as const;
  // 起動の報告で `version` を名乗り、続けて `events` を出す偽の claude。
  function guarded(version: string, ...events: readonly unknown[]): string {
    return fakeClaude(
      lines({ ...INIT, claude_code_version: version }, ...events),
    );
  }

  test("completes when the hook denied the call", async () => {
    const command = guarded(
      "2.1.354",
      toolUse("Bash", { command: "ls" }),
      toolResult("toolu_1", {
        content: "PreToolUse:Bash hook error: no",
        is_error: true,
      }),
      SUCCESS,
    );

    const outcome = await runner(command).run(request(GUARDED));

    expect(outcome.kind).toBe("completed");
  });

  test("stops when a tool that must be denied ran", async () => {
    const command = guarded(
      "2.1.354",
      toolUse("Bash", { command: "ls" }),
      toolResult(),
      SUCCESS,
    );

    const outcome = await runner(command).run(request(GUARDED));

    expect(outcome).toMatchObject({
      kind: "extension_mismatch",
      sessionId: "session-1",
      mismatches: ["a tool that this launch may not call ran: Bash"],
    });
  });

  test("stops when a tool to read ran in a launch that denies every call", async () => {
    const command = guarded(
      "2.1.354",
      toolUse("Read", { file_path: "a.ts" }),
      toolResult(),
      SUCCESS,
    );

    const outcome = await runner(command).run(
      request({ ...GUARDED, denyToolCalls: true }),
    );

    expect(outcome.kind).toBe("extension_mismatch");
  });

  test("still audits the places that it read", async () => {
    const command = guarded(
      "2.1.354",
      toolUse("Read", { file_path: join(folder, "stream") }),
      toolResult(),
      SUCCESS,
    );

    const outcome = await runner(command).run(request(GUARDED));

    expect(outcome.readAudit).toMatchObject({ reads: 1, matched: 1 });
  });

  test("stops at the init event of a version that is too old", async () => {
    const outcome = await runner(guarded("2.1.294", SUCCESS)).run(
      request(GUARDED),
    );

    expect(outcome).toMatchObject({
      kind: "extension_mismatch",
      mismatches: [
        "unsupported claude version for the read guard: 2.1.294 (needs 2.1.295)",
      ],
    });
  });

  test("stops at an init event that does not tell the version", async () => {
    const { claude_code_version: _version, ...init } = INIT;
    const command = fakeClaude(lines(init, SUCCESS));

    const outcome = await runner(command).run(request(GUARDED));

    expect(outcome).toMatchObject({
      mismatches: [
        "unsupported claude version for the read guard: unknown (needs 2.1.295)",
      ],
    });
  });

  test("does not need the version to deny every call", async () => {
    const outcome = await runner(guarded("2.1.294", SUCCESS)).run(
      request({ ...GUARDED, denyToolCalls: true }),
    );

    expect(outcome.kind).toBe("completed");
  });
});

describe("createClaudeRunner reading audit", () => {
  // 作業のフォルダ(worktree)と、その外のフォルダ。外のフォルダへのリンクを、作業のフォルダの中に置く。
  function worktree(): { readonly work: string; readonly outside: string } {
    const work = join(folder, "work");
    const outside = join(folder, "outside");
    mkdirSync(join(work, "src"), { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(work, "src", "a.ts"), "export {};");
    writeFileSync(join(outside, "token.txt"), "token");
    symlinkSync(outside, join(work, "link"));
    return { work, outside };
  }

  test("counts the reads inside the worktree as confined", async () => {
    const { work } = worktree();
    const command = fakeClaude(
      lines(
        INIT,
        toolUse("Read", { file_path: join(work, "src", "a.ts") }, "t1"),
        toolResult("t1"),
        toolUse("Grep", { pattern: "export" }, "t2"),
        toolResult("t2"),
        toolUse("Glob", { pattern: "src/**/*.ts" }, "t3"),
        toolResult("t3"),
        SUCCESS,
      ),
    );

    const outcome = await runner(command).run(
      request({ cwd: work, readOnly: true }),
    );

    expect(outcome.readAudit).toEqual({
      reads: 3,
      matched: 3,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    });
  });

  test("does not count the denied calls of a read-only session as reads", async () => {
    const { work } = worktree();
    const command = fakeClaude(
      lines(
        INIT,
        toolUse("Read", { file_path: join(work, "a.ts") }, "t1"),
        toolResult("t1"),
        SUCCESS,
      ),
    );

    const outcome = await runner(command).run(
      request({ cwd: work, readOnly: true, denyToolCalls: true }),
    );

    expect(outcome.readAudit).toBeUndefined();
  });

  test("does not count a read of a file that the request allows outside the worktree", async () => {
    const { work, outside } = worktree();
    const allowed = join(outside, "token.txt");
    const command = fakeClaude(
      lines(
        INIT,
        toolUse("Read", { file_path: allowed }),
        toolResult(),
        SUCCESS,
      ),
    );

    const outcome = await runner(command).run(
      request({ cwd: work, readOnly: true, readableFiles: [allowed] }),
    );

    expect(outcome.readAudit?.outside).toBe(0);
  });

  test("counts a read outside the worktree as outside", async () => {
    const { work, outside } = worktree();
    const command = fakeClaude(
      lines(
        INIT,
        toolUse("Read", { file_path: join(outside, "token.txt") }),
        toolResult(),
        SUCCESS,
      ),
    );

    const outcome = await runner(command).run(
      request({ cwd: work, readOnly: true }),
    );

    expect(outcome.readAudit).toEqual({
      reads: 1,
      matched: 1,
      outside: 1,
      unconfirmed: 0,
      unknown: 0,
    });
  });

  test("counts a read through a symlink inside the worktree as outside", async () => {
    const { work } = worktree();
    const command = fakeClaude(
      lines(
        INIT,
        toolUse("Read", { file_path: join(work, "link", "token.txt") }),
        toolResult(),
        SUCCESS,
      ),
    );

    const outcome = await runner(command).run(
      request({ cwd: work, readOnly: true }),
    );

    expect(outcome.readAudit).toEqual({
      reads: 1,
      matched: 1,
      outside: 1,
      unconfirmed: 0,
      unknown: 0,
    });
  });

  test("logs the name of a line of an unknown type once, and not its content", async () => {
    const { work } = worktree();
    const command = fakeClaude(
      lines(
        INIT,
        { type: "tool_progress", secret: "do not log this" },
        { type: "tool_progress", secret: "do not log this" },
        SUCCESS,
      ),
    );

    await runner(command).run(request({ cwd: work, readOnly: true }));

    expect(logged).toEqual([
      "The output of the agent had a line or an item of an unknown type: tool_progress",
    ]);
  });

  test("counts a line of an unknown type as unknown in the audit", async () => {
    const { work } = worktree();
    const command = fakeClaude(lines(INIT, { type: "tool_progress" }, SUCCESS));

    const outcome = await runner(command).run(
      request({ cwd: work, readOnly: true }),
    );

    expect(outcome.readAudit?.unknown).toBe(1);
  });

  test("has no audit for a run that is not read-only", async () => {
    const { work, outside } = worktree();
    const command = fakeClaude(
      lines(
        INIT,
        toolUse("Read", { file_path: join(outside, "token.txt") }),
        SUCCESS,
      ),
    );

    const outcome = await runner(command).run(request({ cwd: work }));

    expect(outcome.readAudit).toBeUndefined();
  });

  test("keeps the audit when the run does not finish", async () => {
    const { work, outside } = worktree();
    const command = fakeClaude(
      lines(INIT, toolUse("Read", { file_path: join(outside, "token.txt") })),
    );

    const outcome = await runner(command).run(
      request({ cwd: work, readOnly: true }),
    );

    expect(outcome).toMatchObject({
      kind: "error",
      readAudit: {
        reads: 1,
        matched: 0,
        outside: 1,
        unconfirmed: 1,
        unknown: 0,
      },
    });
  });
});

describe("createClaudeRunner with its commands in the confinement", () => {
  const paths = { worktree: "/w", clone: "/c", outputs: [], runFolders: [] };
  const CONFINED = { kind: "confined", paths } as const;
  const confined = () =>
    request({ place: CONFINED, extensionDir: join(folder, "ext") });

  function writeMcpConfig(server: unknown): void {
    mkdirSync(join(folder, "ext"), { recursive: true });
    writeFileSync(
      join(folder, "ext/mcp.json"),
      JSON.stringify({ mcpServers: { docs: server } }),
    );
  }

  beforeEach(() => {
    writeMcpConfig({ type: "http", url: "http://127.0.0.1/mcp" });
  });

  function confinedRunner(
    confinement: ConfinedAgent | undefined = {
      wrapAgent: (...given) => ({ GIVEN: JSON.stringify(given) }),
    },
  ) {
    return createClaudeRunner({
      command: fakeClaude(lines(INIT, SUCCESS)),
      loginDir: "/data/claude",
      emptyGhConfig: "/data/gh-empty",
      runsDir: "/data/runs",
      env: { PATH: "/usr/bin:/bin", HOME: "/home/me" },
      confinement,
      clock: { now: () => NOW },
      log: () => {},
    });
  }

  test("has the commands wrapped with the folders of the run", async () => {
    await confinedRunner().run(confined());

    expect(JSON.parse(writtenEnv()["GIVEN"] ?? "")).toEqual([
      paths,
      {
        dir: join(folder, "claude"),
        loginDir: "/data/claude",
        env: {
          MISE_IGNORED_CONFIG_PATHS: null,
          MISE_TRUSTED_CONFIG_PATHS: "/data/runs",
        },
      },
    ]);
  });

  // claude 自身は囲いの外で動く。作業のフォルダの `mise.toml` は、書いたコマンドを、囲いの外で動かしうる。
  test("keeps mise outside the confinement from reading the worktree", async () => {
    await confinedRunner().run(confined());

    expect(writtenEnv()).toMatchObject({
      MISE_IGNORED_CONFIG_PATHS: "/data/runs",
    });
  });

  test("wraps nothing on the Mac", async () => {
    await confinedRunner().run(request());

    expect(writtenEnv()).not.toHaveProperty("GIVEN");
  });

  // claude は、これを、前置きを通さずに動かす。
  test("starts nothing when an MCP server has a command that claude does not wrap", async () => {
    writeMcpConfig({ type: "http", url: "http://a.test", headersHelper: "x" });

    const outcome = await confinedRunner().run(confined());

    expect([outcome, existsSync(join(folder, "args"))]).toMatchObject([
      {
        kind: "extension_mismatch",
        mismatches: [
          "the headersHelper of the MCP server docs would run outside the confinement",
        ],
      },
      false,
    ]);
  });

  test("starts a launch that does not get that MCP server", async () => {
    writeMcpConfig({ type: "http", url: "http://a.test", headersHelper: "x" });

    await confinedRunner().run({
      ...confined(),
      readOnly: true,
      expected: { ...EXPECTED, mcpServers: [] },
    });

    expect(existsSync(join(folder, "args"))).toBe(true);
  });

  // 囲いのせいではないので、囲いを直す案内につながる失敗にはしない。
  test("tells a missing claude apart from a confinement that does not work", async () => {
    const outcome = await createClaudeRunner({
      command: "missing-claude",
      loginDir: "/data/claude",
      emptyGhConfig: "/data/gh-empty",
      runsDir: "/data/runs",
      env: { PATH: "/usr/bin:/bin" },
      confinement: { wrapAgent: () => ({}) },
      clock: { now: () => NOW },
      log: () => {},
    }).run(confined());

    expect(outcome).toMatchObject({
      kind: "error",
      detail: "claude could not start: missing-claude",
    });
  });

  test.each([
    ["there is no confinement", undefined, "the confinement is not available"],
    [
      "the commands cannot be wrapped",
      {
        wrapAgent: () => {
          throw new Error("disk full");
        },
      },
      "the commands of claude could not be confined: Error: disk full",
    ],
  ])("starts nothing when %s", async (_when, confinement, detail) => {
    const outcome = await createClaudeRunner({
      command: fakeClaude(lines(INIT, SUCCESS)),
      loginDir: "/data/claude",
      emptyGhConfig: "/data/gh-empty",
      runsDir: "/data/runs",
      env: { PATH: "/usr/bin:/bin" },
      confinement,
      clock: { now: () => NOW },
      log: () => {},
    }).run(confined());

    expect([outcome, existsSync(join(folder, "args"))]).toMatchObject([
      { kind: "sandbox_failed", detail },
      false,
    ]);
  });
});

describe("createClaudeRunner in a sandbox", () => {
  const IN_SANDBOX = { kind: "sandbox", name: "afk-1" } as const;

  // VM の代わりに、偽の sbx が、`folder` に置いた偽の claude を、この Mac で動かす。
  function sandboxRunner(resultGraceMs?: number, sbx?: string) {
    return createClaudeRunner({
      command: "/opt/mac/bin/claude",
      ...(resultGraceMs === undefined ? {} : { resultGraceMs }),
      loginDir: "/data/claude",
      emptyGhConfig: "/data/gh-empty",
      runsDir: "/data/runs",
      env: { PATH: "/usr/bin:/bin", HOME: "/home/me", GH_TOKEN: "secret" },
      sandbox: {
        command: sbx ?? placeFakeSbx(folder, "afk-1"),
        env: {},
        log: () => {},
      },
      clock: { now: () => NOW },
      log: () => {},
    });
  }

  test("completes with the output of the claude inside", async () => {
    fakeClaude(lines(INIT, ASSISTANT, SUCCESS));

    const outcome = await sandboxRunner().run(request({ place: IN_SANDBOX }));

    expect(outcome).toMatchObject({
      kind: "completed",
      sessionId: "session-1",
      resultText: "Done.",
    });
  });

  test("passes the same arguments as on the Mac", async () => {
    await runner(fakeClaude(lines(INIT, SUCCESS))).run(request());
    const onMac = writtenArgs();

    await sandboxRunner().run(request({ place: IN_SANDBOX }));

    expect(writtenArgs()).toEqual(onMac);
  });

  test("keeps mise in the sandbox from reading the folder of a launch that only reads", async () => {
    fakeClaude(lines(INIT, SUCCESS));

    await sandboxRunner().run(request({ place: IN_SANDBOX, readOnly: true }));

    expect(writtenEnv()["MISE_IGNORED_CONFIG_PATHS"]).toBe("/data/runs");
  });

  // VM の中に、この Mac の場所はない。ログインは、`sbx` が Mac の側で付ける。
  test("leaves out what points to this Mac", async () => {
    fakeClaude(lines(INIT, SUCCESS));

    await sandboxRunner().run(request({ place: IN_SANDBOX }));

    const names = Object.keys(writtenEnv());
    expect(
      ["HOME", "CLAUDE_CONFIG_DIR", "GH_CONFIG_DIR"].filter((name) =>
        names.includes(name),
      ),
    ).toEqual([]);
  });

  test("hides the token that the sandbox makes up", async () => {
    fakeClaude(lines(INIT, SUCCESS));

    await sandboxRunner().run(request({ place: IN_SANDBOX }));

    expect(writtenEnv()["GH_TOKEN"]).toBe("");
  });

  test("keeps the rules that hold on the Mac too", async () => {
    fakeClaude(lines(INIT, SUCCESS));

    await sandboxRunner().run(request({ place: IN_SANDBOX }));

    expect(writtenEnv()).toMatchObject({
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
      CLAUDE_CODE_SHELL: "/bin/zsh",
      CLAUDE_ENV_FILE: "/run/ext/shell-env.sh",
      DISABLE_TELEMETRY: "1",
      GIT_CONFIG_COUNT: "4",
    });
  });

  test("sends the records of the calls back to the Mac", async () => {
    fakeClaude(lines(INIT, SUCCESS));

    await sandboxRunner().run(
      request({
        place: IN_SANDBOX,
        telemetry: {
          endpoint: "http://127.0.0.1:23500/agent-telemetry",
          token: "launch-token-1",
        },
      }),
    );

    expect(writtenEnv()["OTEL_EXPORTER_OTLP_LOGS_ENDPOINT"]).toBe(
      "http://host.docker.internal:23500/agent-telemetry",
    );
  });

  test("stops the claude inside when the time is up", async () => {
    fakeClaude(lines(INIT), "exec sleep 60");

    // 混み合うと、短い上限では、中の claude が動き出す前に時間切れになる。止める相手がいる時間切れになるまで、上限を延ばす。
    let started = "";
    for (let limit = SHORT_TIMEOUT_MS; started === ""; limit *= 2) {
      await sandboxRunner().run(
        request({ place: IN_SANDBOX, timeoutMs: limit }),
      );
      started = await textIfAny(join(folder, "pid"));
    }

    expect(await disappearsWithin(Number(started), 3000)).toBe(true);
  });

  // `sbx` だけが落ちると、中の claude は動き続け、続きの起動と重なる。
  test("stops the claude inside when sbx dies", async () => {
    fakeClaude(lines(INIT), "exec sleep 60 >/dev/null 2>&1");
    const running = sandboxRunner().run(
      request({
        place: IN_SANDBOX,
        onInit: () => {
          const group = Number(readFileSync(join(folder, "sbx-group"), "utf8"));
          process.kill(-group, "SIGKILL");
        },
      }),
    );

    const outcome = await running;

    const pid = Number(readFileSync(join(folder, "pid"), "utf8"));
    expect(await disappearsWithin(pid, 3000)).toBe(true);
    expect(outcome).toMatchObject({
      kind: "sandbox_failed",
      sessionId: "session-1",
      detail: "the sandbox could not finish claude (code 137)",
    });
  });

  test("stops the claude inside when the start cannot be recorded", async () => {
    fakeClaude(lines(INIT), "exec sleep 60");

    const running = sandboxRunner().run(
      request({
        place: IN_SANDBOX,
        onInit: () => {
          throw new Error("no database");
        },
      }),
    );

    await expect(running).rejects.toThrow("no database");
    const pid = Number(readFileSync(join(folder, "pid"), "utf8"));
    expect(await disappearsWithin(pid, 3000)).toBe(true);
  });

  test("takes an sbx that cannot start for a failure of the sandbox", async () => {
    const outcome = await sandboxRunner(
      undefined,
      join(folder, "missing-sbx"),
    ).run(request({ place: IN_SANDBOX }));

    expect(outcome.kind).toBe("sandbox_failed");
  });

  test("starts nothing when the sandboxes cannot be used", async () => {
    const outcome = await runner(fakeClaude(lines(INIT, SUCCESS))).run(
      request({ place: IN_SANDBOX }),
    );

    expect([outcome, existsSync(join(folder, "args"))]).toMatchObject([
      {
        kind: "sandbox_failed",
        detail: "the sandbox is not available: sbx is not installed",
      },
      false,
    ]);
  });
});
