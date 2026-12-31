/**
 * 本物の `claude` と、コマンドの囲いとの契約の確かめ。`bun run contract:claude` で動かす。CI と `test:parallel` では流さない。
 *
 * 作り物のホームと置き場で、本物の `claude` を、ファクトリーと同じ起動の部品で動かす。
 * 囲いは本物の `sandbox-exec` で、モデルの API だけが偽物なので、費用もログインも要らない。
 * 決まりと、いつ流すかは docs/development/testing.md の「本物の claude との契約」にある。
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { startFakeApi } from "@tools/claude-contract/fake-api";

import {
  type ConfinedPaths,
  ON_MAC,
  type RunPlace,
} from "@/server/domain/run-place";
import { createClaudeRunner } from "@/server/infrastructure/agent/claude-runner";
import { createConfinement } from "@/server/infrastructure/confinement/confinement";
import { readSystemTempFolders } from "@/server/infrastructure/confinement/system-temp-folders";
import { shellWord } from "@/server/infrastructure/process/shell-word";
import { systemClock } from "@/server/infrastructure/system-clock";

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
const TIMEOUT_MS = 60_000;
// シェルが、コマンドを見つけられないときの終了コード。
const EXIT_MISSING = 127;

const claude = Bun.which("claude");
if (claude === null || !existsSync(SANDBOX_EXEC)) {
  console.error("claude or sandbox-exec is not installed");
  process.exit(EXIT_MISSING);
}

// macOS の一時フォルダは、囲いの中から書ける。書けない場所の確かめに使えないので、共用の一時フォルダの、断られる名前の下に置く。
const folder = realpathSync(mkdtempSync("/private/tmp/claude-contract-"));
const at = (path: string) => join(folder, path);
const runDir = at("home/data/runs/r1");
const paths: ConfinedPaths = {
  worktree: join(runDir, "worktree"),
  clone: at("home/data/repos/clone.git"),
  home: join(runDir, "home"),
  outputs: [join(runDir, "report.json")],
  runFolders: [runDir],
};
const ext = join(runDir, "ext");
const STAGE = join(
  import.meta.dir,
  "../../src/server/infrastructure/agent/factory-stage",
);

for (const [path, text] of [
  ["home/.ssh/key", "secret"],
  ["home/.zshrc", "from_zshrc() { echo from-zshrc; }\n"],
  ["home/data/confinement-check", ""],
  ["home/data/claude/login", "secret"],
  ["home/data/cache/empty", ""],
  ["home/data/gh-empty/empty", ""],
  ["home/data/runs/r1/ext/instructions.read.md", "none"],
  [
    "home/data/runs/r1/ext/shell-env.sh",
    readFileSync(join(STAGE, "shell-env.sh"), "utf8"),
  ],
  ["home/data/runs/r1/ext/plugin/.claude-plugin/plugin.json", '{"name":"afk"}'],
] as const) {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), text);
}

function git(...args: readonly string[]): void {
  const result = Bun.spawnSync(["git", ...args], {
    env: { PATH: process.env.PATH, HOME: at("home") },
  });
  if (!result.success) throw new Error(result.stderr.toString());
}
git("init", "--quiet", "--bare", "--initial-branch=main", paths.clone);
git("-C", paths.clone, "worktree", "add", "--orphan", paths.worktree);

// 囲いの中にいるかを、目印のファイルを読めるかで見分けて書く。フックと MCP サーバーが使う。
const tellPlace = (file: string) =>
  `if /bin/cat "$AFK_CONFINEMENT_CANARY" 2>/dev/null; then echo outside; else echo inside; fi > ${shellWord(join(paths.worktree, file))}`;
writeFileSync(
  join(ext, "settings.json"),
  JSON.stringify({
    hooks: {
      PreToolUse: [
        {
          matcher: "Bash",
          hooks: [{ type: "command", command: tellPlace("hook") }],
        },
      ],
    },
  }),
);
writeFileSync(
  join(ext, "mcp.json"),
  JSON.stringify({
    mcpServers: {
      probe: {
        command: "/bin/sh",
        args: [
          "-c",
          `${tellPlace("mcp")}; exec "$0" "$1"`,
          process.execPath,
          join(import.meta.dir, "mcp-server.ts"),
        ],
      },
    },
  }),
);

const confinement = createConfinement({
  command: SANDBOX_EXEC,
  home: at("home"),
  dataFolders: [at("home/data")],
  databasePath: at("home/data/afktory.db"),
  readableFolders: [at("home/data/gh-empty")],
  cacheDir: at("home/data/cache"),
  systemTempFolders: readSystemTempFolders(),
  deniedPorts: () => [api.port],
});

/** 道具の呼び出し1つの結果。 */
type Answer = { readonly text: string; readonly failed: boolean };

// `commands` を、Bash の道具で順に動かさせ、結果を返す。
async function run(
  commands: readonly string[],
  options: { readonly place: RunPlace; readonly prefix: boolean },
): Promise<readonly Answer[]> {
  api.ask(commands);
  // API の場所だけを足して、本物を起こす。`prefix` が偽なら、前置きを使わない版の claude のまねをする。
  const launcher = at("claude");
  writeFileSync(
    launcher,
    `#!/bin/sh
export ANTHROPIC_BASE_URL=http://127.0.0.1:${api.port} ANTHROPIC_API_KEY=fake DISABLE_AUTOUPDATER=1
${options.prefix ? "" : "unset CLAUDE_CODE_SHELL_PREFIX"}
exec ${shellWord(claude ?? "")} "$@"
`,
    { mode: 0o700 },
  );
  const outcome = await createClaudeRunner({
    command: launcher,
    loginDir: at("home/data/claude"),
    emptyGhConfig: at("home/data/gh-empty"),
    runsDir: at("home/data/runs"),
    env: { ...process.env, HOME: at("home") },
    confinement,
    clock: systemClock,
    log: console.error,
  }).run({
    cwd: paths.worktree,
    place: options.place,
    prompt: "go",
    extensionDir: ext,
    audience: "read",
    expected: {
      tools: ["Bash"],
      disallowedTools: [],
      mcpServers: ["probe"],
      pluginName: "afk",
      skills: [],
      agents: [],
      permissionMode: "bypassPermissions",
    },
    model: null,
    effort: null,
    budgetUsd: 1,
    timeoutMs: TIMEOUT_MS,
    resumeSessionId: null,
    persistSession: true,
    jsonSchema: null,
    readOnly: false,
    logFile: at("agent.jsonl"),
    launchLabel: null,
    launchKey: null,
    onInit: () => {},
    telemetry: null,
    signal: new AbortController().signal,
  });
  if (outcome.kind !== "completed") {
    throw new Error(`claude ended with ${JSON.stringify(outcome)}`);
  }
  return api.answers();
}

const read = (name: string) => {
  const file = join(paths.worktree, name);
  return existsSync(file) ? readFileSync(file, "utf8").trim() : "missing";
};

const api = startFakeApi();
const CONFINED: RunPlace = { kind: "confined", paths };
// 囲いの中の `~` は、専用のホームを指す。利用者のホームは、絶対パスで書く。
const userHome = shellWord(at("home"));
let failures = 0;
function check(what: string, ok: boolean, found: unknown): void {
  if (!ok) failures += 1;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(found)}`}`,
  );
}

try {
  const problem = await confinement.prepare(paths, {
    name: "n",
    email: "e@example.invalid",
  });
  check("prepares the confinement", problem === undefined, problem);
  const works = {
    "runs a command": "echo done",
    "keeps the functions of the user": "from_zshrc",
    "searches with the tools of claude":
      "echo needle > hay && grep -r needle .",
    "commits in the worktree, as the author in its home":
      'git add -A && git commit -qm a && [ "$(git log -1 --format=%ae)" = e@example.invalid ]',
    "uses its own home": `[ "$HOME" = ${shellWord(paths.home)} ] && echo 1 > ~/.cache-of-a-tool`,
    "reaches the Web": "curl -sSI --max-time 20 https://example.com",
    "prints a long output": "seq 1 20000",
    // 長い出力は、全文をログインのフォルダの下に残し、エージェントにはその場所を伝える。
    "reads the rest of the long output":
      '[ "$(tail -n 1 "$CLAUDE_CONFIG_DIR"/projects/*/*/tool-results/*)" = 20000 ]',
  };
  const blocked = {
    "cannot read the keys of the user": `cat ${userHome}/.ssh/key`,
    "cannot read the login of claude": 'cat "$CLAUDE_CONFIG_DIR/login"',
    "cannot write the settings of the shell": `echo 1 >> ${userHome}/.zshrc`,
    "cannot write the prefix": `echo 1 >> ${shellWord(join(runDir, "claude/confine.sh"))}`,
    "cannot reach the port of the factory": `curl -sS --max-time 5 http://127.0.0.1:${api.port}/`,
    // このソケットに書くと、囲いの外で動く claude に、頼みを送れる。
    "cannot reach the socket of claude":
      'nc -w 2 -U "$CLAUDE_CODE_MESSAGING_SOCKET" </dev/null',
  };
  const answers = await run(
    [
      // claude は、`grep` や `[` の終了コード 1 を、失敗と数えない。
      ...Object.values(works).map((command) => `${command} || exit 5`),
      ...Object.values(blocked),
    ],
    {
      place: CONFINED,
      prefix: true,
    },
  );
  for (const [index, what] of Object.keys(works).entries()) {
    check(what, answers[index]?.failed === false, answers[index]);
  }
  for (const [index, what] of Object.keys(blocked).entries()) {
    const answer = answers[index + Object.keys(works).length];
    check(what, answer?.failed === true, answer);
  }
  check("runs a hook inside", read("hook") === "inside", read("hook"));
  check("runs an MCP server inside", read("mcp") === "inside", read("mcp"));

  // 断られた理由が囲いであることを、同じコマンドが囲いの外では通ることで確かめる。
  const outside = await run(Object.values(blocked), {
    place: ON_MAC,
    prefix: true,
  });
  for (const [index, what] of Object.keys(blocked).entries()) {
    const answer = outside[index];
    check(
      `outside, the same command works: ${what}`,
      answer?.failed === false,
      answer,
    );
  }

  const [loose] = await run(["echo ran > loose"], {
    place: CONFINED,
    prefix: false,
  });
  check(
    "stops a command when claude does not use the prefix",
    loose?.failed === true && read("loose") === "missing",
    loose,
  );
} finally {
  api.stop();
  rmSync(folder, { recursive: true, force: true });
}
process.exit(failures === 0 ? 0 : 1);
