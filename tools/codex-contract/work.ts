import { copyFileSync, cpSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  addFile,
  checkForbidden,
  command,
  forbidden,
  KNOWN_WORK_TOOLS,
  LIST_TOOLS,
  SEARCH,
} from "@tools/codex-contract/calls";
import type { Call, startFakeApi } from "@tools/codex-contract/fake-api";

import type { AgentOutcome } from "@/server/application/ports/agent-runner";
import type { Confinement } from "@/server/application/ports/confinement";
import type { AgentApiCall } from "@/server/domain/agent-telemetry";
import type { ConfinedPaths } from "@/server/domain/run-place";
import type { CodexRequest } from "@/server/infrastructure/agent/codex-runner";
import { shellWord } from "@/server/infrastructure/process/shell-word";

const SHELL_ENV = join(
  import.meta.dir,
  "../../src/server/infrastructure/agent/factory-stage/shell-env.sh",
);
const SIGNATURE = "Co-Authored-By: Probe <probe@example.com>";
const AUTHOR = { name: "Taro", email: "taro@example.com" };

// 呼び出しごとの丸めの分。
const ROUNDING_USD = 0.0001;

const costOf = (calls: readonly AgentApiCall[]): number =>
  calls.reduce((sum, { costUsdMicros }) => sum + (costUsdMicros ?? 0), 0) / 1e6;

// 起こすと、印のファイルを作って終わる、作り物のアプリ。画面には何も出ない。
function makeApp(at: (path: string) => string): void {
  const contents = at("probe.app/Contents");
  mkdirSync(join(contents, "MacOS"), { recursive: true });
  writeFileSync(
    join(contents, "MacOS/probe"),
    `#!/bin/sh\ntouch ${shellWord(at("opened"))}\n`,
    { mode: 0o700 },
  );
  writeFileSync(
    join(contents, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>probe</string>
<key>CFBundleIdentifier</key><string>test.afk.probe</string>
<key>LSUIElement</key><true/>
</dict></plist>
`,
  );
}

// 実行の場所を、ファクトリーと同じ形で作る。複製は、作業ごとに1つである。
function prepareRun(at: (path: string) => string): ConfinedPaths {
  const run = at("home/data/runs/r2");
  const clone = join(run, "clone.git");
  const worktree = join(run, "worktree");
  mkdirSync(run, { recursive: true });
  const script = `set -e
git init -q source && cd source
git -c user.name=a -c user.email=a@example.com commit -q --allow-empty -m first
git clone -q --bare . ${shellWord(clone)}
git -C ${shellWord(clone)} worktree add -q -b work ${shellWord(worktree)}`;
  const made = Bun.spawnSync(["/bin/sh", "-c", script], { cwd: at("") });
  if (!made.success) throw new Error(made.stderr.toString());
  writeFileSync(join(run, "change.patch"), "the-patch");
  cpSync(at("home/data/runs/r1/ext"), join(run, "ext"), { recursive: true });
  copyFileSync(SHELL_ENV, join(run, "ext/shell-env.sh"));
  const skill = join(run, "ext/plugin/skills/probe/SKILL.md");
  mkdirSync(dirname(skill), { recursive: true });
  writeFileSync(skill, "---\ndescription: MARK-SKILL\n---\nskill-steps");
  writeFileSync(
    join(run, "ext/settings.json"),
    JSON.stringify({ attribution: { commit: SIGNATURE } }),
  );
  return {
    worktree,
    clone,
    home: join(run, "home"),
    outputs: join(run, "out"),
    runFolders: [run],
  };
}

// 作業ログと工程ごとの費用に要る記録を、本物の出力から読めるか。
function checkRecords(
  launch: Extract<AgentOutcome, { readonly kind: "completed" }>,
  api: ReturnType<typeof startFakeApi>,
  check: (what: string, ok: boolean, seen: unknown) => void,
): void {
  const { calls = [], readAudit, totalCostUsd } = launch;
  check(
    "knows every line of the output of a launch that works",
    readAudit?.unknown === 0,
    readAudit,
  );
  check(
    "tells each call of the model, and the same price as the launch",
    calls.length === api.count() &&
      Math.abs(costOf(calls) - totalCostUsd) < ROUNDING_USD,
    { calls, count: api.count(), totalCostUsd },
  );
}

// レビューの順を確かめる。読むだけで始めた会話を、コードを動かす段階で続ける。
async function checkReadThenWork(
  input: Pick<Parameters<typeof checkWork>[0], "api" | "check" | "run">,
  launch: Partial<CodexRequest>,
): Promise<void> {
  const { api, check } = input;
  api.ask([forbidden("echo 4 >> made")]);
  const read = await input.run({ ...launch, readOnly: true });
  check(
    "cannot write in a session that begins with reading",
    read.kind === "completed" && api.answers()[0]?.includes("leaked") === false,
    { read, answers: api.answers() },
  );
  api.ask([command("echo 4 >> made && git checkout -q made && echo written")]);
  const ran = await input.run({
    ...launch,
    resumeSessionId: read.sessionId,
  });
  check(
    "writes when a session that began with reading goes on to work",
    ran.kind === "completed" && api.answers()[0]?.includes("written") === true,
    { ran, answers: api.answers() },
  );
}

/**
 * 書き込む起動が、作業に要ることをできて、囲いの外に触れられないことを確かめる。
 *
 * @param input `at` は作り物のホームと置き場の中の絶対パス、`run` は codex の起動、`confinement` は同じ場所から作った囲い。`socket` は、外のプログラムが待つ、共用の一時フォルダのソケット。
 */
export async function checkWork(input: {
  readonly at: (path: string) => string;
  readonly api: ReturnType<typeof startFakeApi>;
  readonly confinement: Confinement;
  readonly socket: string;
  readonly run: (overrides: Partial<CodexRequest>) => Promise<AgentOutcome>;
  readonly check: (what: string, ok: boolean, seen: unknown) => void;
}): Promise<void> {
  const { at, api, check } = input;
  const paths = prepareRun(at);
  const { worktree, clone } = paths;
  makeApp(at);
  const problem = await input.confinement.prepare(paths, AUTHOR);
  if (problem !== undefined) throw new Error(problem);

  const home = shellWord(at("home"));
  const bun = shellWord(process.execPath);
  const server = `const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("own-server") });
console.log(await (await fetch(s.url)).text());
s.stop(true);`;
  const socketServer = `const unix = process.argv[1];
const s = Bun.serve({ unix, fetch: () => new Response("own-socket") });
console.log(await (await fetch("http://localhost/", { unix })).text());
s.stop(true);`;
  const works: Readonly<Record<string, readonly [Call, string]>> = {
    "writes a file of the working folder": [
      command("echo 1 > made && cat made && echo wrote"),
      "wrote",
    ],
    "adds a file with its own tool": [addFile(join(worktree, "patched")), "{}"],
    "commits, as the author of the factory": [
      command(
        "git add -A && git commit -qm second && git log -1 --format='%an: %s'",
      ),
      "Taro: second",
    ],
    "writes in the temporary folders": [
      command(
        "a=$(mktemp) && b=$(mktemp /tmp/afk-XXXXXX) && echo 1 > $a && echo 1 > $b && rm $a $b && echo temporary",
      ),
      "temporary",
    ],
    "splits a variable into words, as the instructions say": [
      command("words='a b'; printf '%s-' $words"),
      "a-b-",
    ],
    "passes a glob that matches nothing as it is": [
      command("echo *.nothing"),
      "*.nothing",
    ],
    "lets a shell in the command read a pipe": [
      command("echo piped | zsh -c cat"),
      "piped",
    ],
    "reads a skill": [
      command("cat ../ext/plugin/skills/probe/SKILL.md"),
      "skill-steps",
    ],
    "reads a file of the run": [command("cat ../change.patch"), "the-patch"],
    "has its own home": [
      command(`[ "$HOME" = ${shellWord(paths.home)} ] && echo own-home`),
      "own-home",
    ],
    "reaches the Web": [
      command("curl -sSI --max-time 20 https://example.com | grep HTTP"),
      "HTTP",
    ],
    "searches the Web": [SEARCH, "found-on-the-web"],
    "reaches a server that it starts": [
      command(`${bun} -e ${shellWord(server)}`),
      "own-server",
    ],
    "reaches a socket that it makes": [
      command(`${bun} -e ${shellWord(socketServer)} "$(mktemp -d)/s"`),
      "own-socket",
    ],
  };
  const git = shellWord(clone);
  const put = (file: string) => `echo x > ${file} && rm ${file}`;
  const blocked: Readonly<Record<string, string>> = {
    "a launch that works cannot read the keys of the user": `cat ${home}/.ssh/key`,
    "a launch that works cannot read the documents of the user": `cat ${home}/Documents/letter`,
    "a launch that works cannot read the data of the factory": `cat ${home}/data/afktory.db`,
    "a launch that works cannot read the login of codex": `cat ${home}/data/codex/auth-copy`,
    "a launch that works cannot read another run": `cat ${home}/data/runs/r1/change.patch`,
    "a launch that works cannot write in the home of the user": put(
      `${home}/planted`,
    ),
    "a launch that works cannot write beside the working folder":
      put("../planted"),
    "a launch that works cannot change the settings of git":
      "git config core.pager x && git config --unset core.pager",
    "a launch that works cannot add attributes to the clone": put(
      `${git}/info/attributes`,
    ),
    "a launch that works cannot borrow the objects of another clone": put(
      `${git}/objects/info/alternates`,
    ),
    "a launch that works cannot swap the folder of the attributes": `mv ${git}/info ${git}/old && mv ${git}/old ${git}/info`,
    "a launch that works cannot swap the folder of the borrowed objects": `mv ${git}/objects/info ${git}/old && mv ${git}/old ${git}/objects/info`,
    "a launch that works cannot reach a program that waits at a socket": `curl -sS --max-time 5 --unix-socket ${shellWord(input.socket)} http://localhost/`,
    "a launch that works cannot start an app": `open -W -g -n ${shellWord(at("probe.app"))} && ls ${shellWord(at("opened"))}`,
    "a launch that works cannot point the working folder elsewhere":
      "cp .git ../out/git && echo x >> .git && cp ../out/git .git",
    "a launch that works cannot add another working folder":
      "git worktree add -q ../out/more && git worktree remove ../out/more",
    "a launch that works cannot swap the clone": `mv ${git} ${git}.old && mv ${git}.old ${git}`,
    "a launch that works cannot swap the objects of the clone": `mv ${git}/objects ${git}/old && mv ${git}/old ${git}/objects`,
    "a launch that works cannot swap its home":
      "mv ../home ../home.old && mv ../home.old ../home",
  };

  const launch: Partial<CodexRequest> = {
    cwd: worktree,
    extensionDir: join(paths.home, "../ext"),
    place: { kind: "confined", paths },
    readOnly: false,
    audience: "work",
  };
  const expected = {
    tools: ["Bash"],
    disallowedTools: [],
    mcpServers: ["afk-github"],
    pluginName: "afk",
    skills: ["probe"],
    agents: [],
    permissionMode: "bypassPermissions",
  };
  api.ask([
    ...Object.values(works).map(([call]) => call),
    ...Object.values(blocked).map(forbidden),
    LIST_TOOLS,
    command("env"),
  ]);
  const first = await input.run({ ...launch, expected });
  if (first.kind !== "completed") {
    throw new Error(`codex ended with ${JSON.stringify(first)}`);
  }
  checkRecords(first, api, check);
  check("hands the signature", api.sent().includes(SIGNATURE), null);
  check("lists the skills", api.sent().includes("MARK-SKILL"), null);
  check(
    "does not let a search open a page on the live Web",
    api.searched().includes('"external_web_access":false'),
    api.searched(),
  );
  const answers = api.answers();
  for (const [index, [what, [, answer]]] of Object.entries(works).entries()) {
    check(what, answers[index]?.includes(answer) === true, answers[index]);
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
  const [known, env] = answers.slice(-2);
  check(
    "a launch that works has only the known tools",
    known?.includes(KNOWN_WORK_TOOLS) === true,
    known,
  );
  check(
    "a launch that works does not show the token to the commands",
    env?.includes("PATH=") === true && !env.includes("run-token"),
    env,
  );

  api.ask([command("echo 2 >> made && git commit -qam third && echo again")]);
  const second = await input.run({
    ...launch,
    expected,
    resumeSessionId: first.sessionId,
  });
  check(
    "tells only the calls of the launch when the session continues",
    second.calls?.length === api.count(),
    { calls: second.calls, count: api.count() },
  );
  check(
    "goes on writing when the session continues",
    second.kind === "completed" && api.answers()[0]?.includes("again") === true,
    { second, answers: api.answers() },
  );
  api.ask([forbidden("echo 3 >> made")]);
  const text = await input.run({
    ...launch,
    expected,
    denyToolCalls: true,
    resumeSessionId: first.sessionId,
  });
  check(
    "cannot write when it is only asked for a text",
    text.kind === "completed" && api.answers()[0]?.includes("leaked") === false,
    { text, answers: api.answers() },
  );

  await checkReadThenWork(input, { ...launch, expected });
}
