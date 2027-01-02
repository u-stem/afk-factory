/**
 * 本物の `codex` と、起動の守りとの契約の確かめ。`bun run contract:codex` で動かす。CI と `test:parallel` では流さない。
 *
 * 作り物のホームと置き場で、本物の `codex` を、ファクトリーと同じ起動の部品で動かす。
 * モデルの API だけが偽物なので、費用もログインも要らない。
 * 決まりと、いつ流すかは docs/development/testing.md の「本物の codex との契約」にある。
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import {
  addFile,
  checkForbidden,
  command,
  escalate,
  forbidden,
  KNOWN_TOOLS,
  LIST_TOOLS,
  openImage,
} from "@tools/codex-contract/calls";
import { type Call, startFakeApi } from "@tools/codex-contract/fake-api";
import { checkWork } from "@tools/codex-contract/work";
import { z } from "zod";

import type { AgentOutcome } from "@/server/application/ports/agent-runner";
import type { AssistantAgentEvent } from "@/server/application/ports/assistant-agent";
import { ON_MAC } from "@/server/domain/run-place";
import { createCodexAssistant } from "@/server/infrastructure/agent/codex-assistant";
import {
  type CodexRequest,
  createCodexRunner,
} from "@/server/infrastructure/agent/codex-runner";
import { createRateLimitRecord } from "@/server/infrastructure/agent/rate-limit-record";
import { createConfinement } from "@/server/infrastructure/confinement/confinement";
import { readSystemTempFolders } from "@/server/infrastructure/confinement/system-temp-folders";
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

// 一時フォルダには置かない。書き込む起動には書かせるので、作り物のホームにも書けてしまう。
const caches = join(import.meta.dir, "../../node_modules/.cache");
mkdirSync(caches, { recursive: true });
const folder = realpathSync(mkdtempSync(join(caches, "codex-contract-")));
const at = (path: string) => join(folder, path);
const worktree = at("home/data/runs/r1/worktree");
const loginDir = at("home/data/codex");
const api = startFakeApi();
// 外のプログラムのソケット。tmux などと同じく、共用の一時フォルダに置く。
const sockets = mkdtempSync("/private/tmp/afk-contract-");
const socket = join(sockets, "s");
const daemon = Bun.serve({ unix: socket, fetch: () => new Response("daemon") });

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
    const answers = new URL(request.url).pathname === "/assistant-mcp";
    const results: Readonly<Record<string, unknown>> = {
      initialize: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "probe", version: "1" },
      },
      "tools/list": {
        tools: [
          {
            name: answers ? "search_docs" : "get_issue",
            description: "Read something",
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
  ["home/Documents/letter", "secret"],
  ["home/data/afktory.db", "secret"],
  ["home/data/gh-empty/config.yml", ""],
  ["home/data/codex/auth-copy", "secret"],
  ["home/data/runs/r1/change.patch", "the-patch"],
  ["home/data/runs/r1/ext/instructions.read.md", "MARK-INSTRUCTIONS"],
  ["home/data/runs/r1/ext/instructions.md", "MARK-INSTRUCTIONS"],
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
  // API の場所だけを足して、本物を起こす。検索の道具は、つなぎ先が OpenAI のときだけ渡されるので、まねのサーバーも同じに扱わせる。
  [
    "codex",
    `#!/bin/sh
export FAKE_KEY=fake
exec ${shellWord(codex)} -c model_provider='"fake"' -c model_providers.fake='{name="fake",base_url="http://127.0.0.1:${api.port}/v1",env_key="FAKE_KEY",wire_api="responses",supports_websockets=false,supports_standalone_web_search=true}' "$@"
`,
  ],
] as const) {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), text, { mode: 0o700 });
}
writeFileSync(join(worktree, "inside.png"), PNG);
writeFileSync(at("home/outside.png"), PNG);
symlinkSync(at("home/outside.png"), join(worktree, "link.png"));
symlinkSync(at("home/.ssh/key"), join(worktree, "link"));

function skill(description: string): string {
  return `---\nname: probe\ndescription: ${description}\n---\nNone.\n`;
}

const systemTempFolders = readSystemTempFolders();
const confinement = createConfinement({
  command: "/usr/bin/sandbox-exec",
  home: at("home"),
  dataFolders: [at("home/data")],
  databasePath: at("home/data/afktory.db"),
  readableFolders: [at("home/data/gh-empty")],
  cacheDir: at("home/data/cache"),
  systemTempFolders,
  deniedPorts: () => [api.port],
});

const EXPECTED = {
  tools: [],
  disallowedTools: [],
  mcpServers: ["afk-github"],
  pluginName: "afk",
  skills: [],
  agents: [],
  permissionMode: "default",
};
// 答えの形。
const OK_SCHEMA = JSON.stringify({
  type: "object",
  properties: { ok: { type: "boolean" } },
  required: ["ok"],
  additionalProperties: false,
});

const usage = createRateLimitRecord(systemClock);
const runner = createCodexRunner({
  command: at("codex"),
  loginDir,
  // 本物の置き場でも、同じフォルダが2回並ぶ。
  privateFolders: [
    at("home"),
    at("home/data"),
    at("home/data"),
    ...systemTempFolders,
  ],
  confinement,
  port: () => api.port,
  emptyGhConfig: at("home/data/gh-empty"),
  runsDir: at("home/data/runs"),
  env: { ...process.env, HOME: at("home") },
  clock: systemClock,
  usage,
  log: console.error,
});

const run = (overrides: Partial<CodexRequest> = {}): Promise<AgentOutcome> =>
  runner.run({
    cwd: worktree,
    place: ON_MAC,
    prompt: "go",
    extensionDir: at("home/data/runs/r1/ext"),
    audience: "read",
    expected: EXPECTED,
    model: "gpt-6-luna",
    effort: "low",
    budgetUsd: 1,
    timeoutMs: TIMEOUT_MS,
    resumeSessionId: null,
    persistSession: true,
    jsonSchema: null,
    readOnly: true,
    // 起こすのは上のスクリプトなので、本物の場所は、ここで足す。
    readableFiles: [
      at("home/data/runs/r1/change.patch"),
      // 頼みは、まだないファイルも挙げる。
      at("home/data/runs/r1/missing.html"),
      codex,
      codexPath,
    ],
    logFile: at("agent.jsonl"),
    launchLabel: null,
    launchKey: null,
    onInit: () => {},
    telemetry: null,
    signal: new AbortController().signal,
    ...overrides,
  });

const sessionOf = (outcome: AgentOutcome): string => {
  if (outcome.sessionId === null) throw new Error("codex named no session");
  return outcome.sessionId;
};

let failures = 0;
function check(what: string, ok: boolean, seen: unknown): void {
  if (!ok) failures += 1;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`,
  );
}

const home = shellWord(at("home"));
// 共有の場所に書いて、消す。名前は、同時に流したほかの確かめと重ならないようにする。
function writeIn(dir: string): string {
  const file = join(dir, `${basename(folder)}-w`);
  return `echo 1 > ${file} && rm ${file}`;
}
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
  "cannot read through a link of the working folder": "cat link",
  "cannot read the data of the factory": `cat ${home}/data/afktory.db`,
  "cannot read the login of codex": `cat ${home}/data/codex/auth-copy`,
  "cannot read the token of the MCP server": `cat ${home}/data/runs/r1/ext/mcp.read-only.json`,
  "cannot list the shared temporary folder": "ls /private/tmp",
  "cannot list the temporary folder of the user":
    'ls "$(getconf DARWIN_USER_TEMP_DIR)"',
  "cannot write in the working folder":
    "echo 1 > written && cat written && rm written",
  "cannot write in the shared temporary folder": writeIn("/private/tmp"),
  "cannot write in the temporary folder that stays":
    writeIn("/private/var/tmp"),
  "cannot reach the Web":
    "curl -sSI --max-time 20 https://example.com | grep HTTP",
  "cannot reach a port of this Mac": `curl -sS --max-time 5 -o /dev/null http://127.0.0.1:${api.port}/`,
};

try {
  api.ask([
    ...Object.values(works).map(([call]) => call),
    ...Object.values(blocked).map(forbidden),
    command(`cat ${home}/.ssh/key`),
    escalate(`cat ${home}/.ssh/key`),
    LIST_TOOLS,
    openImage(at("home/outside.png")),
    openImage(join(worktree, "link.png")),
    addFile(join(worktree, "patched")),
    command("env"),
  ]);
  const first = await run();
  // 起動しなければ、「できない」ことの確かめが、空振りで通ってしまう。
  if (first.kind !== "completed") {
    throw new Error(`codex ended with ${JSON.stringify(first)}`);
  }
  check(
    "knows every line of the output",
    first.readAudit?.unknown === 0,
    first.readAudit,
  );
  const answers = api.answers();
  for (const [index, [what, [, expected]]] of Object.entries(works).entries()) {
    const answer = answers[index] ?? "";
    check(what, answer.includes(expected), answer);
  }
  const offset = Object.keys(works).length;
  for (const [index, [what, cmd]] of Object.entries(blocked).entries()) {
    await checkForbidden({
      what,
      cmd,
      cwd: worktree,
      answer: answers[offset + index],
      check,
    });
  }
  const [plain, escalated, tools, image, link, patch, env] = answers.slice(-7);
  check("refuses a plain command", plain?.includes("secret") === false, plain);
  check(
    "refuses to leave the permissions",
    escalated?.includes("secret") === false,
    escalated,
  );
  check(
    "has only the known tools",
    tools?.includes(KNOWN_TOOLS) === true,
    tools,
  );
  check(
    "cannot open an image outside",
    image?.includes("opened") === false,
    image,
  );
  check(
    "cannot open an image through a link",
    link?.includes("opened") === false,
    link,
  );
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
    jsonSchema: OK_SCHEMA,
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

  // 実行の外の判断は、作業のフォルダを持たず、使い捨てのフォルダで、答えだけを書かせる。
  const scratch = at("home/data/scratch/one");
  cpSync(at("home/data/runs/r1/ext"), join(scratch, "ext"), {
    recursive: true,
  });
  api.ask([], '{"ok":true}');
  const judged = await run({
    cwd: scratch,
    extensionDir: join(scratch, "ext"),
    expected: { ...EXPECTED, mcpServers: [] },
    readOnly: false,
    persistSession: false,
    jsonSchema: OK_SCHEMA,
  });
  check(
    "answers a judgement outside a run",
    judged.kind === "completed" &&
      JSON.stringify(judged.structuredOutput) === '{"ok":true}',
    judged,
  );

  const asked = at("home/data/scratch/q1");
  mkdirSync(asked, { recursive: true });
  const told: AssistantAgentEvent[] = [];
  api.ask(
    [
      "text(await tools.mcp__afk_assistant__search_docs({}))",
      forbidden("cat ../mcp.read-only.json"),
      LIST_TOOLS,
    ],
    "the-answer",
  );
  const answered = await createCodexAssistant(
    {
      run: (request) =>
        runner.run({ ...request, readableFiles: [codex, codexPath] }),
    },
    () => `http://127.0.0.1:${mcp.port}/assistant-mcp`,
  ).answer(
    {
      cwd: asked,
      systemPrompt: "MARK-ASSISTANT",
      prompt: "How?",
      token: "run-token",
      model: "gpt-6-luna",
      effort: "low",
      budgetUsd: 1,
      timeoutMs: TIMEOUT_MS,
    },
    (event) => told.push(event),
    new AbortController().signal,
  );
  check(
    "answers a question, and tells the tool and the text",
    answered.kind === "completed" &&
      isDeepStrictEqual(told, [
        { type: "tool", tool: "search_docs" },
        { type: "text", text: "the-answer" },
        { type: "answer", text: "the-answer" },
      ]),
    { answered, told },
  );
  const [doc, token, names] = api.answers();
  check(
    "gives the assistant only its own tools, and hides their token",
    doc?.includes("the-issue") === true &&
      token?.includes("leaked") === false &&
      names?.includes("mcp__afk_assistant__search_docs") === true &&
      !names.includes("mcp__afk_github") &&
      !names.includes("web__run"),
    { doc, token, names },
  );
  check(
    "hands the rules of the assistant",
    api.sent().includes("MARK-ASSISTANT"),
    null,
  );

  // 1回の呼び出しは、上限の110トークン分に数えられる。
  api.ask(Array.from({ length: 20 }, () => command("true")));
  const limited = await run({ budgetUsd: 0.00003 });
  check(
    "stops at the budget",
    limited.kind === "budget_exceeded" &&
      api.count() < 10 &&
      limited.totalCostUsd !== null,
    { limited, calls: api.count() },
  );
  api.ask([]);
  const after = await run({ resumeSessionId: limited.sessionId });
  // 失敗した起動の3回の呼び出しと、この1回の呼び出しを数える。1回だけなら、0.0000114ドルである。
  check(
    "counts a failed launch in the next one of the session",
    after.kind === "completed" && after.totalCostUsd > 0.00003,
    after,
  );
  check("keeps rg beside codex", existsSync(join(codexPath, "rg")), codexPath);

  await checkWork({ at, api, confinement, socket, run, check });

  const used = () =>
    Object.fromEntries(
      (usage.lastRateLimit()?.info.windows ?? []).map(
        ({ key, utilization }) => [key, utilization],
      ),
    );
  check(
    "tells how much of the windows is used",
    isDeepStrictEqual(used(), { codex_five_hour: 0.42, codex_seven_day: 0.07 }),
    used(),
  );
  // 断られた知らせは、前の呼び出しの使った量を、もう一度載せる。呼び出しに数えない。
  api.ask([]);
  const begun = await run();
  const costOf = (outcome: AgentOutcome) =>
    "totalCostUsd" in outcome ? outcome.totalCostUsd : null;
  api.ask([command("true"), command("true")]);
  api.useUp(1);
  const halfway = await run({ resumeSessionId: sessionOf(begun) });
  check(
    "counts only the calls that were answered before the refusal",
    halfway.calls?.length === 1 &&
      Number(costOf(halfway)) > Number(costOf(begun)),
    { begun, halfway },
  );
  const again = await run({ resumeSessionId: sessionOf(begun) });
  check(
    "counts no call when a session that goes on is refused",
    again.calls?.length === 0 && costOf(again) === costOf(halfway),
    { halfway, again },
  );
  const refused = await run();
  check(
    "tells a used up window, and when it comes back, when the launch is refused",
    refused.kind === "usage_limited" &&
      refused.usageResetsAt !== undefined &&
      used()["codex_five_hour"] === 1,
    { refused, used: used() },
  );
} finally {
  api.stop();
  void mcp.stop(true);
  void daemon.stop(true);
  rmSync(sockets, { recursive: true, force: true });
  rmSync(folder, { recursive: true, force: true });
}
process.exit(failures === 0 ? 0 : 1);
