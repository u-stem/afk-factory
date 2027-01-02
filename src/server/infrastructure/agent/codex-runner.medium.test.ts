import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";
import { z } from "zod";

import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import { ON_MAC } from "@/server/domain/run-place";
import {
  type CodexRequest,
  createCodexRunner,
} from "@/server/infrastructure/agent/codex-runner";

const NOW = new Date("2027-01-02T03:04:05.000Z");

const SESSION = "01a2d401-670f-7fb1-9e11-4d66137dbd17";
const STARTED = { type: "thread.started", thread_id: SESSION };
const TURN = { type: "turn.started" };
const MESSAGE = {
  type: "item.completed",
  item: { id: "item_9", type: "agent_message", text: "Looks good." },
};
const COMMAND = {
  id: "item_1",
  type: "command_execution",
  command: "cat a",
  aggregated_output: "a",
  exit_code: 0,
};
const COMPLETED = {
  type: "turn.completed",
  usage: { input_tokens: 1_000_000, output_tokens: 100_000 },
};
const failed = (message: string) => ({
  type: "turn.failed",
  error: { message },
});

let folder: string;
let logged: string[];
let recorded: RateLimitInfo[];
const at = (path: string) => join(folder, path);

beforeEach(() => {
  logged = [];
  recorded = [];
  folder = realpathSync(mkdtempSync(join(tmpdir(), "codex-runner-")));
  for (const name of ["login", "worktree", "ext", "bin"]) mkdirSync(at(name));
  writeFileSync(at("ext/instructions.read.md"), "Read with care.\n");
  writeFileSync(at("ext/shell-env.sh"), "FROM_SHELL_ENV=read\n");
  writeFileSync(
    at("ext/settings.json"),
    JSON.stringify({ attribution: { commit: "Co-Authored-By: Probe" } }),
  );
  writeFileSync(
    at("ext/mcp.read-only.json"),
    JSON.stringify({
      mcpServers: {
        "afk-github": {
          type: "http",
          url: "http://127.0.0.1:1/agent-mcp",
          headers: { Authorization: "Bearer run-token" },
        },
      },
    }),
  );
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 偽の codex を置く。`sandbox` は `check` のシェルの文で答え、`exec` は `events` を出してから `after` を動かす。
// 受け取った引数と、起動ごとの設定と、MCP の接続の値を、ファイルに残す。本物の codex には触れない。
function fakeCodex(
  events: readonly unknown[],
  { check = "exit 0", after = "" } = {},
): void {
  writeFileSync(
    at("stream"),
    events
      .map((event) =>
        typeof event === "string" ? `${event}\n` : `${JSON.stringify(event)}\n`,
      )
      .join(""),
  );
  placeFakeCommand(
    at("bin/codex"),
    [
      `if [ "$1" = sandbox ]; then ${check}; fi`,
      `printf '%s\\0' "$@" > "${folder}/args"`,
      `/bin/cat "$CODEX_HOME"/afk-*.config.toml > "${folder}/config"`,
      `printf '%s' "$AFK_MCP_TOKEN" > "${folder}/token"`,
      `while [ $# -gt 0 ]; do [ "$1" = --output-schema ] && /bin/cat "$2" > "${folder}/schema"; shift; done`,
      `/bin/cat "${folder}/stream"`,
      after,
    ].join("\n"),
  );
}

function request(overrides: Partial<CodexRequest> = {}): CodexRequest {
  return {
    cwd: at("worktree"),
    place: ON_MAC,
    prompt: "Review it",
    extensionDir: at("ext"),
    audience: "read",
    expected: {
      tools: ["Read"],
      disallowedTools: [],
      mcpServers: [],
      pluginName: "afk",
      skills: [],
      agents: [],
      permissionMode: "default",
    },
    model: "gpt-6.2-sol",
    effort: null,
    budgetUsd: 1,
    timeoutMs: 10_000,
    resumeSessionId: null,
    persistSession: true,
    jsonSchema: null,
    readOnly: true,
    logFile: at("agent.jsonl"),
    launchLabel: null,
    launchKey: null,
    onInit: () => {},
    telemetry: null,
    signal: new AbortController().signal,
    ...overrides,
  };
}

const run = (
  overrides: Partial<CodexRequest> = {},
  resultGraceMs?: number,
  env: Readonly<Record<string, string>> = { PATH: "/usr/bin:/bin" },
) =>
  createCodexRunner({
    command: at("bin/codex"),
    loginDir: at("login"),
    privateFolders: [at("home"), at("data")],
    confinement: {
      access: (paths) => ({
        files: new Map([[paths.worktree, "write"]]),
        env: { HOME: paths.home },
      }),
    },
    port: () => 23_500,
    emptyGhConfig: at("gh-empty"),
    runsDir: at("runs"),
    env: { ...env, HOME: at("home") },
    clock: { now: () => NOW },
    usage: {
      recordRateLimit: (windows) => {
        recorded.push(windows);
      },
    },
    log: (message) => {
      logged.push(message);
    },
    ...(resultGraceMs === undefined ? {} : { resultGraceMs }),
  }).run(request(overrides));

// ファイルを書き換えてよい、作業の起動。
const working = (): Partial<CodexRequest> => ({
  readOnly: false,
  place: {
    kind: "confined",
    paths: {
      worktree: at("worktree"),
      clone: at("clone.git"),
      home: at("own-home"),
      outputs: at("out"),
      runFolders: [folder],
    },
  },
});

const args = () => readFileSync(at("args"), "utf8").split("\0").slice(0, -1);
const config = (): unknown =>
  Bun.TOML.parse(readFileSync(at("config"), "utf8"));

describe("a finished launch", () => {
  beforeEach(() => fakeCodex([STARTED, TURN, MESSAGE, COMPLETED]));

  test("gives the last message and the price of the tokens", async () => {
    expect(await run()).toMatchObject({
      kind: "completed",
      sessionId: SESSION,
      resultText: "Looks good.",
      totalCostUsd: 3,
      rateLimit: null,
    });
  });

  test("starts codex when the server has no PATH", async () => {
    expect(await run({}, undefined, {})).toHaveProperty("kind", "completed");
  });

  test("tells the session and the model at the start", async () => {
    const seen: unknown[] = [];
    await run({ onInit: (init) => void seen.push(init) });
    expect(seen).toEqual([
      { sessionId: SESSION, claudeCodeVersion: null, model: "gpt-6.2-sol" },
    ]);
  });

  test("starts codex with its own configuration", async () => {
    await run();
    expect(args()).toEqual([
      "exec",
      "--json",
      "--strict-config",
      "--ignore-rules",
      "--skip-git-repo-check",
      "--profile",
      expect.stringMatching(/^afk-/),
      "--cd",
      at("worktree"),
      "--model",
      "gpt-6.2-sol",
      "--",
      "Review it",
    ]);
  });

  test("passes the effort, the session and the choice not to keep it", async () => {
    await run({
      effort: "high",
      resumeSessionId: "t0",
      persistSession: false,
    });
    expect(args().slice(-7)).toEqual([
      "--effort",
      "high",
      "--ephemeral",
      "resume",
      "t0",
      "--",
      "Review it",
    ]);
  });

  test("lets codex read the working folder and the named files only", async () => {
    writeFileSync(at("change.patch"), "");
    await run({ readableFiles: [at("change.patch")] });
    const codex = realpathSync(at("bin/codex"));
    expect(config()).toHaveProperty(["permissions", "afk", "filesystem"], {
      ":root": "deny",
      ":minimal": "read",
      ":slash_tmp": "deny",
      "/private/var/tmp": "deny",
      [at("home")]: "deny",
      [at("login")]: "deny",
      [at("data")]: "deny",
      [codex]: "read",
      [join(dirname(dirname(codex)), "codex-path")]: "read",
      [at("worktree")]: "read",
      [at("change.patch")]: "read",
    });
  });

  test("hands the instructions of the audience", async () => {
    await run();
    expect(config()).toHaveProperty(
      "developer_instructions",
      expect.stringContaining("Read with care."),
    );
  });

  test("hands the token of the MCP server outside the configuration", async () => {
    await run({
      expected: { ...request().expected, mcpServers: ["afk-github"] },
    });
    expect([
      readFileSync(at("token"), "utf8"),
      readFileSync(at("config"), "utf8").includes("run-token"),
    ]).toEqual(["run-token", false]);
  });

  test("removes the old configurations that a crash left, and nothing else", async () => {
    const name = (digit: string) =>
      `afk-${digit.repeat(8)}-0000-4000-8000-000000000000.config.toml`;
    const hoursAgo = (hours: number) =>
      new Date(NOW.getTime() - hours * 60 * 60 * 1000);
    for (const [file, hours] of [
      [name("a"), 25],
      [name("b"), 23],
      ["auth.json", 25],
    ] as const) {
      writeFileSync(at(`login/${file}`), "");
      utimesSync(at(`login/${file}`), NOW, hoursAgo(hours));
    }
    await run();
    expect(readdirSync(at("login")).toSorted()).toEqual([
      name("b"),
      "auth.json",
      "confinement-check",
    ]);
  });

  test("leaves no configuration behind", async () => {
    await run();
    expect(readdirSync(at("login"))).toEqual(["confinement-check"]);
  });

  test("marks the launch and the time of each line in the log", async () => {
    await run({ launchLabel: "implementing" });
    const lines = readFileSync(at("agent.jsonl"), "utf8").trim().split("\n");
    expect([lines.length, JSON.parse(lines[1] ?? "")]).toEqual([
      5,
      {
        ...STARTED,
        written_at: NOW.toISOString(),
        launch_id: expect.stringMatching(/^afk-/),
      },
    ]);
  });

  test("writes no output when it is given no file", async () => {
    const outcome = await run({ logFile: null });

    expect([outcome.kind, existsSync(at("agent.jsonl"))]).toEqual([
      "completed",
      false,
    ]);
  });
});

describe("a launch that works", () => {
  beforeEach(() => fakeCodex([STARTED, TURN, MESSAGE, COMPLETED]));

  test("gives the commands the places of the confinement and the files of codex, and never the login", async () => {
    await run(working());
    const codex = realpathSync(at("bin/codex"));

    expect(config()).toHaveProperty(["permissions", "afk", "filesystem"], {
      ":root": "read",
      ":minimal": "read",
      ":slash_tmp": "write",
      "/private/var/tmp": "deny",
      [at("worktree")]: "write",
      [codex]: "read",
      [join(dirname(dirname(codex)), "codex-path")]: "read",
      [at("login")]: "deny",
    });
  });

  test("gives the commands their own home, and no login of git or gh", async () => {
    await run(working());

    expect(config()).toHaveProperty(
      ["shell_environment_policy", "set"],
      expect.objectContaining({
        HOME: at("own-home"),
        GH_CONFIG_DIR: at("gh-empty"),
        GIT_CONFIG_KEY_0: "credential.helper",
        GIT_CONFIG_VALUE_0: "",
      }),
    );
  });

  test("tells codex the signature of the commits", async () => {
    await run(working());

    expect(config()).toHaveProperty(
      "developer_instructions",
      expect.stringContaining("Co-Authored-By: Probe"),
    );
  });

  test("tells codex the skills that the run was given", async () => {
    mkdirSync(at("ext/plugin/skills/deploy"), { recursive: true });
    writeFileSync(
      at("ext/plugin/skills/deploy/SKILL.md"),
      "---\ndescription: Deploys it.\n---\nSteps",
    );
    await run({
      ...working(),
      expected: { ...request().expected, skills: ["deploy"] },
    });

    expect(config()).toHaveProperty(
      "developer_instructions",
      expect.stringContaining(
        `（\`${at("ext/plugin/skills/deploy/SKILL.md")}\`）: Deploys it.`,
      ),
    );
  });

  // 読むのは、初めのシェルだけである。コマンドが起こすほかの zsh では、標準入力を閉じると、パイプで渡した文を読めない。
  test("has the shell read the settings of the factory once", async () => {
    await run(working());
    const { ZDOTDIR } = z
      .object({
        shell_environment_policy: z.object({
          set: z.object({ ZDOTDIR: z.string() }),
        }),
      })
      .parse(config()).shell_environment_policy.set;
    const show = 'echo "${FROM_SHELL_ENV-none}"';

    const shell = Bun.spawnSync(
      ["/bin/zsh", "-c", `${show}; /bin/zsh -c '${show}'`],
      { env: { HOME: at("own-home"), ZDOTDIR } },
    );

    expect(shell.stdout.toString()).toBe("read\nnone\n");
  });

  // PR の文などを書かせる起動。codex には、道具を渡さない方法がないので、書かせない守りにする。
  test.each([
    ["must not call a tool", () => ({ denyToolCalls: true })],
    [
      "has no tools",
      () => ({ expected: { ...request().expected, tools: [] } }),
    ],
  ])("only reads when it %s", async (_case, overrides) => {
    await run({ ...working(), ...overrides() });

    expect(config()).toHaveProperty(
      ["permissions", "afk", "filesystem", at("worktree")],
      "read",
    );
  });
});

describe("the usage windows", () => {
  const RECORD = `sessions/2027/01/02/rollout-2027-01-02T13-48-47-${SESSION}.jsonl`;
  const LINE = JSON.stringify({
    timestamp: NOW.toISOString(),
    payload: {
      type: "token_count",
      info: {
        last_token_usage: { input_tokens: 1000, output_tokens: 100 },
        total_token_usage: { input_tokens: 1000, output_tokens: 100 },
      },
      rate_limits: {
        limit_id: "codex",
        primary: {
          used_percent: 42,
          window_minutes: 300,
          resets_at: 1_798_882_832,
        },
        secondary: null,
      },
    },
  });
  const USAGE: RateLimitInfo = {
    status: "allowed",
    resetsAt: null,
    limitType: null,
    observedAt: NOW,
    windows: [
      {
        key: "codex_five_hour",
        utilization: 0.42,
        resetsAt: new Date(1_798_882_832_000),
      },
    ],
  };

  test.each([
    ["finished", [STARTED, TURN, MESSAGE, COMPLETED]],
    [
      "failed",
      [STARTED, TURN, { type: "turn.failed", error: { message: "limit" } }],
    ],
  ])("are kept from the session of a launch that %s", async (_case, events) => {
    fakeCodex(events);
    mkdirSync(dirname(at(`login/${RECORD}`)), { recursive: true });
    writeFileSync(at(`login/${RECORD}`), LINE);

    await run();

    expect(recorded).toEqual([USAGE]);
  });

  test("come with the calls of the launch", async () => {
    fakeCodex([STARTED, TURN, MESSAGE, COMPLETED]);
    mkdirSync(dirname(at(`login/${RECORD}`)), { recursive: true });
    writeFileSync(at(`login/${RECORD}`), LINE);

    const { calls } = await run();

    expect(calls).toEqual([
      expect.objectContaining({
        model: "gpt-6.2-sol",
        costUsdMicros: 3000,
      }),
    ]);
  });

  test("come with the price of a launch that failed", async () => {
    fakeCodex([STARTED, TURN, failed("stream disconnected")]);
    mkdirSync(dirname(at(`login/${RECORD}`)), { recursive: true });
    writeFileSync(at(`login/${RECORD}`), LINE);

    expect(await run()).toMatchObject({ kind: "error", totalCostUsd: 0.003 });
  });

  describe("when one is used up", () => {
    const usedUp = (timestamp: Date) =>
      LINE.replace(NOW.toISOString(), timestamp.toISOString()).replace(
        '"used_percent":42',
        '"used_percent":100',
      );
    const runWith = async (line: string, last: object) => {
      fakeCodex([STARTED, TURN, last]);
      mkdirSync(dirname(at(`login/${RECORD}`)), { recursive: true });
      writeFileSync(at(`login/${RECORD}`), line);
      return run();
    };

    test("make a launch that failed wait for the reset", async () => {
      expect(
        await runWith(usedUp(NOW), failed("You have hit your usage limit.")),
      ).toEqual(
        expect.objectContaining({
          kind: "usage_limited",
          usageResetsAt: new Date(1_798_882_832_000),
          rateLimit: null,
        }),
      );
    });

    test("do not change a launch that finished", async () => {
      expect(await runWith(usedUp(NOW), COMPLETED)).toHaveProperty(
        "kind",
        "completed",
      );
    });

    test("do not count when an earlier launch was told", async () => {
      expect(
        await runWith(
          usedUp(new Date(NOW.getTime() - 1)),
          failed("stream disconnected"),
        ),
      ).toHaveProperty("kind", "error");
    });
  });

  test("do not change the outcome when they cannot be read", async () => {
    fakeCodex([STARTED, TURN, MESSAGE, COMPLETED]);
    mkdirSync(dirname(at(`login/${RECORD}`)), { recursive: true });
    writeFileSync(at(`login/${RECORD}`), LINE, { mode: 0o000 });

    const { kind, calls } = await run();

    expect([kind, recorded, calls, logged]).toEqual([
      "completed",
      [],
      [],
      [expect.stringContaining("Could not read the usage of codex: ")],
    ]);
  });
});

describe("the shape of the answer", () => {
  const answer = (text: string) => ({
    ...MESSAGE,
    item: { ...MESSAGE.item, text },
  });

  test("hands the schema to codex in the strict form", async () => {
    fakeCodex([STARTED, answer('{"ok":true}'), COMPLETED]);
    await run({ jsonSchema: '{"type":"object","properties":{}}' });
    expect(JSON.parse(readFileSync(at("schema"), "utf8"))).toEqual({
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    });
  });

  test("reads the last message as the structured output", async () => {
    fakeCodex([STARTED, answer('{"ok":true}'), COMPLETED]);
    expect(await run({ jsonSchema: "{}" })).toHaveProperty("structuredOutput", {
      ok: true,
    });
  });

  test("gives no structured output for a message that is not JSON", async () => {
    fakeCodex([STARTED, answer("no"), COMPLETED]);
    expect(await run({ jsonSchema: "{}" })).toHaveProperty(
      "structuredOutput",
      undefined,
    );
  });
});

describe("the record of the reads", () => {
  test("counts the calls that came back and those that did not", async () => {
    fakeCodex([
      STARTED,
      { type: "item.started", item: COMMAND },
      { type: "item.completed", item: COMMAND },
      {
        type: "item.completed",
        item: {
          id: "item_2",
          type: "mcp_tool_call",
          server: "afk-github",
          tool: "get_issue",
          arguments: {},
        },
      },
      { type: "item.started", item: { ...COMMAND, id: "item_3" } },
      COMPLETED,
    ]);
    expect(await run()).toHaveProperty("readAudit", {
      reads: 1,
      matched: 2,
      outside: 0,
      unconfirmed: 1,
      unknown: 0,
    });
  });

  test("counts each line it does not know, and logs each type once", async () => {
    fakeCodex([
      STARTED,
      { type: "turn.paused" },
      { type: "turn.paused" },
      "{",
      COMPLETED,
    ]);
    expect([await run(), logged]).toEqual([
      expect.objectContaining({
        readAudit: expect.objectContaining({ unknown: 3 }),
      }),
      [
        "The output of codex had a line or an item of an unknown type: turn.paused",
        "The output of codex had a line or an item of an unknown type: broken",
      ],
    ]);
  });
});

describe("a failed launch", () => {
  test("names the budget that the factory gave", async () => {
    fakeCodex([STARTED, failed("budget reached")]);
    expect(await run()).toMatchObject({
      kind: "budget_exceeded",
      sessionId: SESSION,
      totalCostUsd: null,
    });
  });

  test("lets codex write its record before it ends", async () => {
    fakeCodex([STARTED, failed("budget reached")], {
      after: `/bin/sleep 0.2; echo > "${at("record")}"; exit 1`,
    });
    await run();
    expect(existsSync(at("record"))).toBe(true);
  });

  test("keeps the message of codex", async () => {
    fakeCodex([STARTED, failed("You’ve hit your usage limit.")]);
    expect(await run()).toMatchObject({
      kind: "error",
      detail: "You’ve hit your usage limit.",
    });
  });

  test("does not trust a result without a session", async () => {
    fakeCodex([COMPLETED]);
    expect(await run()).toMatchObject({
      kind: "error",
      detail: "codex did not name its session",
    });
  });

  test("reports an end without a result", async () => {
    fakeCodex([STARTED], { after: "echo broken >&2; exit 7" });
    expect(await run()).toMatchObject({
      kind: "error",
      detail: "codex exited with code 7 without a result\nbroken",
    });
  });

  test("keeps a result when codex does not end by itself", async () => {
    fakeCodex([STARTED, MESSAGE, COMPLETED], { after: "/bin/sleep 30" });
    expect(await run({}, 50)).toHaveProperty("kind", "completed");
  });
});

describe("the check before the launch", () => {
  test.each([
    [3, "the commands could still read outside the working folder"],
    [4, "the commands could still write where they must not"],
    [5, "the commands could not read the working folder"],
    [6, "the commands could not run rg"],
    [7, "the commands could still reach a port of this Mac"],
    [8, "the commands could not write in the working folder"],
    [9, "codex sandbox failed with exit code 9: odd"],
  ])("does not start codex after the exit code %p", async (code, detail) => {
    fakeCodex([], { check: `echo odd >&2; exit ${code}` });
    expect([await run(), existsSync(at("args"))]).toEqual([
      expect.objectContaining({ kind: "sandbox_failed", detail }),
      false,
    ]);
  });

  // 守りの外で流せば、どちらの確かめも、ログインのフォルダを読めてしまう。
  test.each([
    ["a launch that reads", () => ({})],
    ["a launch that works", working],
  ])("sees that the permissions do not work for %s", async (_case, launch) => {
    fakeCodex([], { check: 'shift 4; exec "$@"' });

    expect(await run(launch())).toMatchObject({
      kind: "sandbox_failed",
      detail: "the commands could still read outside the working folder",
    });
  });

  test("does not call a check that was stopped a hole", async () => {
    fakeCodex([], { check: "/bin/sleep 30" });
    expect(await run({ signal: AbortSignal.timeout(100) })).toMatchObject({
      kind: "error",
      detail: "the check of the permissions of codex was stopped",
    });
  });

  test("reports that codex cannot start after the check", async () => {
    fakeCodex([], { check: `/bin/rm -rf "${at("worktree")}"; exit 0` });
    expect(await run()).toMatchObject({
      kind: "error",
      detail: expect.stringContaining("codex could not start"),
    });
  });

  test.each([
    ".env",
    "AGENTS.md",
    "AGENTS.override.md",
    "config.toml",
    "environments.toml",
  ])("refuses a %s that would apply to every launch", async (name) => {
    fakeCodex([]);
    writeFileSync(at(`login/${name}`), "");
    expect(await run()).toMatchObject({
      kind: "error",
      detail: expect.stringContaining(`${name} must not exist`),
    });
  });

  test.each([
    ["works without the confinement", { readOnly: false }],
    ["belongs in a VM", { place: { kind: "sandbox", name: "afk-1" } }],
  ] as const)("does not start a launch that %s", async (_case, launch) => {
    fakeCodex([STARTED, MESSAGE, COMPLETED]);
    expect([await run(launch), existsSync(at("args"))]).toEqual([
      expect.objectContaining({
        kind: "error",
        detail:
          "codex can only work on this Mac, and only write where the commands are confined",
      }),
      false,
    ]);
  });

  test("takes a launch without tools, which cannot write either", async () => {
    fakeCodex([STARTED, MESSAGE, COMPLETED]);
    expect(
      await run({
        readOnly: false,
        expected: { ...request().expected, tools: [] },
      }),
    ).toHaveProperty("kind", "completed");
  });

  test("calls a check that used up the time a timeout", async () => {
    fakeCodex([], { check: "/bin/sleep 30" });
    expect(await run({ timeoutMs: 100 })).toMatchObject({
      kind: "timed_out",
      detail: "codex did not start within 100 ms",
    });
  });

  test("starts when another server removes its configuration meanwhile", async () => {
    fakeCodex([STARTED, MESSAGE, COMPLETED]);
    symlinkSync(
      at("gone"),
      at("login/afk-00000000-0000-4000-8000-000000000000.config.toml"),
    );
    expect(await run()).toHaveProperty("kind", "completed");
  });

  test("reports that codex is not installed", async () => {
    expect(await run()).toMatchObject({
      kind: "error",
      detail: expect.stringContaining("codex could not start"),
    });
  });

  // 足りないまま作業させると、リポジトリが頼ることを、黙って飛ばす。
  test("refuses an MCP server that the extension of the repository adds", async () => {
    fakeCodex([]);
    const expected = {
      ...request().expected,
      mcpServers: ["afk-github", "docs"],
    };
    expect(await run({ ...working(), expected })).toMatchObject({
      kind: "error",
      detail: expect.stringContaining(
        "codex cannot use an MCP server that the extension adds: docs",
      ),
    });
  });

  test("cleans up when the instructions are missing", async () => {
    fakeCodex([]);
    rmSync(at("ext/instructions.read.md"));
    await run();
    expect(readdirSync(at("login"))).toEqual([]);
  });
});
