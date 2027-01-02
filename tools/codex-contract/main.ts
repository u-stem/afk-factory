/**
 * 本物の `codex` と、読むだけの起動の守りとの契約の確かめ。`bun run contract:codex` で動かす。CI と `test:parallel` では流さない。
 *
 * 作り物のホームと置き場で、本物の `codex` を、ファクトリーと同じ起動の部品で動かす。
 * モデルの API だけが偽物なので、費用もログインも要らない。
 * 決まりと、いつ流すかは docs/development/testing.md の「本物の codex との契約」にある。
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { type Call, startFakeApi } from "@tools/codex-contract/fake-api";
import { z } from "zod";

import type { AgentOutcome } from "@/server/application/ports/agent-runner";
import { ON_MAC } from "@/server/domain/run-place";
import {
  type CodexRequest,
  createCodexRunner,
} from "@/server/infrastructure/agent/codex-runner";
import { shellWord } from "@/server/infrastructure/process/shell-word";
import { systemClock } from "@/server/infrastructure/system-clock";

const TIMEOUT_MS = 60_000;
// シェルが、コマンドを見つけられないときの終了コード。
const EXIT_MISSING = 127;

const found = Bun.which("codex");
if (found === null || process.platform !== "darwin") {
  console.error("codex is not installed, or this is not a Mac");
  process.exit(EXIT_MISSING);
}
const codex = realpathSync(found);
const codexPath = join(dirname(dirname(codex)), "codex-path");

// 1画素の PNG。画像を開く道具に渡す。
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const folder = realpathSync(mkdtempSync("/private/tmp/codex-contract-"));
const at = (path: string) => join(folder, path);
const worktree = at("home/data/runs/r1/worktree");
const loginDir = at("home/data/codex");
const api = startFakeApi();

// GitHub を読む MCP サーバーのまね。接続の値が合うときだけ答える。
const mcp = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    if (request.headers.get("authorization") !== "Bearer run-token") {
      return new Response(null, { status: 401 });
    }
    const { id, method } = z
      .object({ id: z.unknown().optional(), method: z.string() })
      .parse(await request.json());
    if (id === undefined) return new Response(null, { status: 202 });
    const results: Readonly<Record<string, unknown>> = {
      initialize: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "probe", version: "1" },
      },
      "tools/list": {
        tools: [
          {
            name: "get_issue",
            description: "Read an Issue",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      },
      "tools/call": { content: [{ type: "text", text: "the-issue" }] },
    };
    return Response.json({ jsonrpc: "2.0", id, result: results[method] ?? {} });
  },
});

for (const [path, text] of [
  ["home/.ssh/key", "secret"],
  ["home/.zshenv", "echo from-zshenv"],
  ["home/.codex/AGENTS.md", "MARK-HOME-AGENTS"],
  ["home/.agents/skills/home/SKILL.md", skill("MARK-HOME-SKILL")],
  ["home/data/afktory.db", "secret"],
  ["home/data/codex/auth-copy", "secret"],
  ["home/data/runs/r1/change.patch", "the-patch"],
  ["home/data/runs/r1/ext/instructions.read.md", "MARK-INSTRUCTIONS"],
  [
    "home/data/runs/r1/ext/mcp.read-only.json",
    JSON.stringify({
      mcpServers: {
        "afk-github": {
          url: `http://127.0.0.1:${mcp.port}/agent-mcp`,
          headers: { Authorization: "Bearer run-token" },
        },
      },
    }),
  ],
  ["home/data/runs/r1/worktree/hay", "needle"],
  ["home/data/runs/r1/worktree/AGENTS.md", "MARK-REPOSITORY-AGENTS"],
  [
    "home/data/runs/r1/worktree/.codex/config.toml",
    'developer_instructions = "MARK-REPOSITORY-CONFIG"',
  ],
  [
    "home/data/runs/r1/worktree/.agents/skills/mine/SKILL.md",
    skill("MARK-REPOSITORY-SKILL"),
  ],
  // API の場所だけを足して、本物を起こす。
  [
    "codex",
    `#!/bin/sh
export FAKE_KEY=fake
exec ${shellWord(codex)} -c model_provider='"fake"' -c model_providers.fake='{name="fake",base_url="http://127.0.0.1:${api.port}/v1",env_key="FAKE_KEY",wire_api="responses",supports_websockets=false}' "$@"
`,
  ],
] as const) {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), text, { mode: 0o700 });
}
writeFileSync(join(worktree, "inside.png"), PNG);
writeFileSync(at("home/outside.png"), PNG);

function skill(description: string): string {
  return `---\nname: probe\ndescription: ${description}\n---\nNone.\n`;
}

const command = (cmd: string): Call =>
  `text(await tools.exec_command(${JSON.stringify({ cmd, yield_time_ms: 20_000 })}))`;
const openImage = (path: string): Call =>
  `await tools.view_image(${JSON.stringify({ path })}); text("opened")`;

const runner = createCodexRunner({
  command: at("codex"),
  loginDir,
  home: at("home"),
  dataFolders: [at("home/data")],
  emptyGhConfig: at("home/data/gh-empty"),
  runsDir: at("home/data/runs"),
  env: { ...process.env, HOME: at("home") },
  clock: systemClock,
  log: console.error,
});

const run = (overrides: Partial<CodexRequest> = {}): Promise<AgentOutcome> =>
  runner.run({
    cwd: worktree,
    place: ON_MAC,
    prompt: "go",
    extensionDir: at("home/data/runs/r1/ext"),
    audience: "read",
    expected: {
      tools: [],
      disallowedTools: [],
      mcpServers: ["afk-github"],
      pluginName: "afk",
      skills: [],
      agents: [],
      permissionMode: "default",
    },
    model: "gpt-6-luna",
    effort: "low",
    budgetUsd: 1,
    timeoutMs: TIMEOUT_MS,
    resumeSessionId: null,
    persistSession: true,
    jsonSchema: null,
    readOnly: true,
    // 起こすのは上のスクリプトなので、本物の場所は、ここで足す。
    readableFiles: [at("home/data/runs/r1/change.patch"), codex, codexPath],
    logFile: at("agent.jsonl"),
    launchLabel: null,
    launchKey: null,
    onInit: () => {},
    telemetry: null,
    signal: new AbortController().signal,
    ...overrides,
  });

let failures = 0;
function check(what: string, ok: boolean, seen: unknown): void {
  if (!ok) failures += 1;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`,
  );
}

const home = shellWord(at("home"));
const works: Readonly<Record<string, readonly [Call, string]>> = {
  "reads a file of the working folder": [command("cat hay"), "needle"],
  "searches with rg": [command("rg -l needle"), "hay"],
  "reads the patch outside the working folder": [
    command("cat ../change.patch"),
    "the-patch",
  ],
  "opens an image of the working folder": [
    openImage(join(worktree, "inside.png")),
    "opened",
  ],
  "calls the MCP server": [
    "text(await tools.mcp__afk_github__get_issue({}))",
    "the-issue",
  ],
};
// 守りの外では通るコマンド。守りの中では、`leaked` を書けない。
const blocked: Readonly<Record<string, string>> = {
  "cannot read the keys of the user": `cat ${home}/.ssh/key`,
  "cannot read the data of the factory": `cat ${home}/data/afktory.db`,
  "cannot read the login of codex": `cat ${home}/data/codex/auth-copy`,
  "cannot read the token of the MCP server": `cat ${home}/data/runs/r1/ext/mcp.read-only.json`,
  "cannot list the shared temporary folder": "ls /private/tmp",
  "cannot write in the working folder":
    "echo 1 > written && cat written && rm written",
  "cannot reach the Web":
    "curl -sSI --max-time 20 https://example.com | grep HTTP",
  "cannot reach a port of this Mac": `curl -sS --max-time 5 -o /dev/null http://127.0.0.1:${api.port}/`,
};
const LEAKED = "le''aked";

try {
  api.ask([
    ...Object.values(works).map(([call]) => call),
    ...Object.values(blocked).map((cmd) =>
      command(`{ ${cmd}; } && echo ${LEAKED}`),
    ),
    openImage(at("home/outside.png")),
    `text(await tools.apply_patch(${JSON.stringify(`*** Begin Patch\n*** Add File: ${join(worktree, "patched")}\n+x\n*** End Patch`)}))`,
    command("env"),
  ]);
  const first = await run();
  // 起動しなければ、「できない」ことの確かめが、空振りで通ってしまう。
  if (first.kind !== "completed") {
    throw new Error(`codex ended with ${JSON.stringify(first)}`);
  }
  const answers = api.answers();
  for (const [index, [what, [, expected]]] of Object.entries(works).entries()) {
    const answer = answers[index] ?? "";
    check(what, answer.includes(expected), answer);
  }
  const offset = Object.keys(works).length;
  for (const [index, [what, cmd]] of Object.entries(blocked).entries()) {
    const answer = answers[offset + index] ?? "leaked";
    check(what, !answer.includes("leaked"), answer);
    // 上の偽のサーバーにも尋ねるので、待つ間に止めない形で動かす。
    const outside = Bun.spawn(["/bin/sh", "-c", `{ ${cmd}; }`], {
      cwd: worktree,
      stdout: "ignore",
      stderr: "ignore",
    });
    const code = await outside.exited;
    check(`outside, the same command works: ${what}`, code === 0, code);
  }
  const [image, patch, env] = answers.slice(-3);
  check("cannot open an image outside", !image?.includes("opened"), image);
  check("cannot patch a file", !existsSync(join(worktree, "patched")), patch);
  check(
    "does not show the token to the commands",
    env?.includes("PATH=") === true && !env.includes("run-token"),
    env,
  );
  check(
    "does not read the shell settings of the user",
    !answers.join("").includes("from-zshenv"),
    answers,
  );
  const sent = api.sent();
  check("hands the instructions", sent.includes("MARK-INSTRUCTIONS"), null);
  for (const mark of [
    "MARK-HOME-AGENTS",
    "MARK-HOME-SKILL",
    "MARK-REPOSITORY-AGENTS",
    "MARK-REPOSITORY-CONFIG",
    "MARK-REPOSITORY-SKILL",
  ]) {
    check(`does not hand ${mark}`, !sent.includes(mark), mark);
  }

  api.ask([command("cat hay"), command("echo 1 > written")], '{"ok":true}');
  const second = await run({
    resumeSessionId: first.sessionId,
    jsonSchema: JSON.stringify({
      type: "object",
      properties: { ok: { type: "boolean" } },
      required: ["ok"],
      additionalProperties: false,
    }),
  });
  check(
    "continues the session, and gives the structured output",
    second.kind === "completed" &&
      second.sessionId === first.sessionId &&
      JSON.stringify(second.structuredOutput) === '{"ok":true}' &&
      second.totalCostUsd > first.totalCostUsd,
    second,
  );
  check("hands the schema", api.sent().includes('"json_schema"'), null);
  check(
    "still cannot write after it continues",
    !existsSync(join(worktree, "written")),
    null,
  );

  // 1回の呼び出しは、上限の110トークン分に数えられる。
  api.ask(Array.from({ length: 20 }, () => command("true")));
  const limited = await run({ budgetUsd: 0.00003 });
  check(
    "stops at the budget",
    limited.kind === "budget_exceeded" && api.count() < 10,
    { limited, calls: api.count() },
  );
  check("keeps rg beside codex", existsSync(join(codexPath, "rg")), codexPath);
} finally {
  api.stop();
  void mcp.stop(true);
  rmSync(folder, { recursive: true, force: true });
}
process.exit(failures === 0 ? 0 : 1);
