/**
 * 本物の `sbx` との契約の確かめ。`bun run contract:sandbox` で動かす。CI と `test:parallel` では流さない。
 *
 * 使い捨ての VM とひな形を作り、ファクトリーが頼る振る舞いを、本物のアダプターで1つずつ確かめて、消す。
 * ほかの VM とひな形には触れない。ただし、1時間より古い `afk-template-` の VM は、ひな形を作る部品が残りものとして消す。
 * 決まりと、いつ流すかは docs/development/testing.md の「本物の sbx との契約」にある。
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { READ_GUARD_MINIMUM_VERSION } from "@/server/domain/read-guard";
import { HOST_IN_SANDBOX } from "@/server/domain/run-place";
import { sandboxedAgentEnv } from "@/server/infrastructure/agent/agent-env";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";
import {
  resolveSbxCommand,
  sandboxExecArgv,
} from "@/server/infrastructure/sandbox/sbx-command";
import { createSbxReadiness } from "@/server/infrastructure/sandbox/sbx-readiness";
import { createSbxSandbox } from "@/server/infrastructure/sandbox/sbx-sandbox";
import { createSbxTemplates } from "@/server/infrastructure/sandbox/sbx-templates";
import { createSbxTool } from "@/server/infrastructure/sandbox/sbx-tool";
import { createSbxUsageReader } from "@/server/infrastructure/sandbox/sbx-usage";
import { createShellCommandRunner } from "@/server/infrastructure/shell-command-runner";

// `sbx` は、つながらない VM を30秒で止める。それより長く待つ。
const IDLE_MS = 40_000;
const COMMAND_TIMEOUT_MS = 120_000;
// シェルが、コマンドを見つけられないときの終了コード。
const EXIT_SBX_MISSING = 127;

const command = resolveSbxCommand(process.env);
if (command === undefined || !existsSync(command)) {
  console.error("sbx is not installed");
  process.exit(EXIT_SBX_MISSING);
}

const registry = createProcessRegistry();
const sandbox = createSbxSandbox({ command, env: process.env, registry });
// 後始末は、シグナルで `registry` のコマンドを止めた後にも流すので、`registry` を渡さない。
const cleaner = createSbxSandbox({ command, env: process.env });
const readiness = createSbxReadiness({ command, env: process.env, registry });
const usage = createSbxUsageReader({ command, env: process.env, registry });
const tool = createSbxTool({ command, env: process.env, registry });
const name = `afk-contract-${crypto.randomUUID().slice(0, 8)}`;
const folder = mkdtempSync(join(tmpdir(), "afk-sandbox-contract-"));
const work = join(folder, "work");
const shared = join(folder, "shared");
const tools = join(folder, "tools");
// 読むだけで見せるフォルダと、その中の、書かせるフォルダ。実行の場所と同じ形である。
const run = join(folder, "run");
const outputs = join(run, "out");
for (const path of [work, shared, tools, run, outputs]) mkdirSync(path);

// 道具を入れたひな形と、そこから作る VM。
const toolsName = `${name}-tools`;
const templateOptions = {
  command,
  env: process.env,
  // この Mac の版によらず、版を選んで入れる所まで流す。
  claudeVersion: async () => READ_GUARD_MINIMUM_VERSION,
  bun: { path: process.execPath, version: Bun.version },
  repository: name,
};
const templates = createSbxTemplates({ ...templateOptions, registry });
const templateCleaner = createSbxTemplates(templateOptions);

// リポジトリのコマンドを、VM の中で流す。
const commands = createShellCommandRunner({
  env: {},
  registry,
  // この契約は、VM だけを使う。
  confinement: { wrap: (_folders, argv) => [...argv], env: () => ({}) },
  sandbox: {
    command,
    env: process.env,
    log: console.log,
    commandEnv: {
      ...sandboxedAgentEnv({
        runsDir: folder,
        disableGitHooks: false,
        readsMiseConfig: true,
      }),
      GREETING: "a=b c",
    },
  },
});
const runCommandAt = (
  at: { readonly name: string; readonly cwd: string },
  script: string,
  timeoutMs = COMMAND_TIMEOUT_MS,
) =>
  commands.run(at.cwd, script, timeoutMs, new AbortController().signal, {
    place: { kind: "sandbox", name: at.name },
  });

const answering = () =>
  Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => new Response(request.headers.get("Host")),
  });
const open = answering();
const closed = answering();

// VM の中でシェルのコマンドを流し、終了コードと出力を返す。流せなければ、理由の文字列を返す。
async function inside(script: string, signal?: AbortSignal) {
  const argv = sandboxExecArgv({ command: command ?? "", name, cwd: work }, [
    "/bin/sh",
    "-c",
    script,
  ]);
  return runCommandResult(argv, {
    cwd: folder,
    env: { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "" },
    timeoutMs: COMMAND_TIMEOUT_MS,
    registry,
    signal,
  });
}

// 引数に `script` を持つ `sbx` を、落ちたように止める。
async function killClientOf(script: string): Promise<void> {
  await runCommandResult(["/usr/bin/pkill", "-KILL", "-f", `sbx .*${script}`], {
    cwd: folder,
    env: {},
    timeoutMs: COMMAND_TIMEOUT_MS,
  });
}

const outputOf = async (script: string) => {
  const result = await inside(script);
  return typeof result === "string" ? result : result.stdout.trim();
};
const exitCodeOf = async (script: string) => {
  const result = await inside(script);
  return typeof result === "string" ? result : result.exitCode;
};
const statusOf = (url: string) =>
  outputOf(`curl -s -o /dev/null -m 15 -w '%{http_code}' ${url}`);
const listed = async () =>
  (await sandbox.list())?.find((one) => one.name === name);
const namesNow = async () => (await cleaner.list())?.map((one) => one.name);
const namesBefore = await namesNow();
// 残っている VM の名前。一覧を読めなければ undefined。ないことと取り違えないためである。
// ひな形を作る間の VM（`afk-template-`）の名前は、作る側が決める。始める前になかったものを、この確かめのものとみなす。
// ほかのサーバーが途中で作り始めたものも、これに入る。名前からは見分けられない。
const leftBehind = async () => {
  const names = await namesNow();
  if (names === undefined || namesBefore === undefined) return undefined;
  return names.filter(
    (one) =>
      [name, toolsName].includes(one) ||
      (one.startsWith("afk-template-") && !namesBefore.includes(one)),
  );
};

const failures: string[] = [];
// シグナルを受けたか。受けた後は、確かめの続きを流さない。
let stopping = false;
async function check(
  what: string,
  actual: () => Promise<unknown>,
  expected: unknown,
): Promise<void> {
  if (stopping) return;
  const value = await actual();
  if (stopping) return;
  const ok = Bun.deepEquals(value, expected);
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (ok) return;
  failures.push(what);
  console.log(
    `  expected ${JSON.stringify(expected)}, got ${JSON.stringify(value)}`,
  );
}

// 閉じているはずの先に、どれも届かないか。
async function checkClosed(when: string): Promise<void> {
  const host = `http://${HOST_IN_SANDBOX}`;
  const places = [
    ["another port of the Mac", `${host}:${closed.port}/`],
    ["the web port of the Mac", `${host}/`],
    ["the home network", "http://192.168.0.1/"],
    ["the Tailscale network", "http://100.100.100.100/"],
  ] as const;
  for (const [place, url] of places) {
    await check(`does not reach ${place}${when}`, () => statusOf(url), "403");
  }
  // HTTPS を断る中継は、つなぐ所までは 200 と答えて、すぐに切る。許していて相手がいなければ、つなぐ所が 502 になる。
  await check(
    `does not reach the HTTPS port of the Mac${when}`,
    () =>
      outputOf(
        "curl -s -o /dev/null -m 15 -w '%{http_code} %{http_connect}' https://host.docker.internal/",
      ),
    "000 200",
  );
}

async function checkAll(): Promise<void> {
  // Claude にログインしていない Mac では `docker_login_missing` になる。どちらでも、2つの一覧の形は読めている。
  await check(
    "reads whether the logins are there",
    async () => (await readiness.read()) !== "docker_not_ready",
    true,
  );
  await check(
    "makes a sandbox",
    () =>
      sandbox.create({
        name,
        mounts: [
          { path: work, readOnly: false },
          { path: outputs, readOnly: false },
          { path: shared, readOnly: true },
          { path: run, readOnly: true },
        ],
        cpus: 2,
        memoryMib: 2048,
        template: null,
        hostPort: open.port ?? 0,
      }),
    { ok: true },
  );
  const made = await listed();
  await check(
    "lists it with its size",
    async () => [made?.running, made?.cpus, made?.memoryMib],
    [true, 2, 2048],
  );
  // 前の版が作った VM を、この一覧で見分ける。
  await check(
    "lists the folders that may be written",
    async () => made?.writable.toSorted(),
    [outputs, work].toSorted(),
  );
  await check("passes the exit code on", () => exitCodeOf("exit 7"), 7);
  await check(
    "writes to the folder of the work",
    async () => [await exitCodeOf(`touch ${work}/a`), existsSync(`${work}/a`)],
    [0, true],
  );
  await check(
    "does not write to a read-only folder",
    async () => [
      await exitCodeOf(`touch ${shared}/a 2>/dev/null`),
      existsSync(`${shared}/a`),
    ],
    [1, false],
  );
  await check(
    "writes to a folder inside a read-only one, but not around it",
    async () => [
      await exitCodeOf(`touch ${outputs}/a`),
      await exitCodeOf(`touch ${run}/a 2>/dev/null`),
      existsSync(`${outputs}/a`),
      existsSync(`${run}/a`),
    ],
    [0, 1, true, false],
  );
  // 依存のコードは、VM の中では、管理者にもなれる。
  await check(
    "does not write there as an administrator who mounts it again",
    async () => {
      // `mount -o remount,rw` と同じ。VM に `mount` がないので、番号(arm64 の mount(2)、MS_REMOUNT)で呼ぶ。
      const remount =
        'my ($s, $d, $t, $f) = ("none", $ARGV[0], "none", 32); exit(syscall(40, $s, $d, $t, $f, 0) == 0 ? 0 : 1)';
      return [
        await exitCodeOf(`sudo -n perl -e '${remount}' ${run}`),
        await exitCodeOf(`sudo -n touch ${run}/a 2>/dev/null`),
        existsSync(`${run}/a`),
      ];
    },
    [0, 1, false],
  );
  await check(
    "gives Docker the larger disk",
    async () =>
      Number(
        await outputOf(
          "df -BG --output=size /var/lib/docker | tail -1 | tr -dc 0-9",
        ),
      ) >= 35,
    true,
  );
  const host = `http://${HOST_IN_SANDBOX}`;
  await check(
    "reaches the web",
    () => statusOf("https://www.iana.org/"),
    "200",
  );
  await check(
    "reaches the port of the factory",
    () => statusOf(`${host}:${open.port}/`),
    "200",
  );
  await checkClosed("");

  await exitCodeOf(
    "docker run -d --name kept alpine sleep 600 >/dev/null 2>&1",
  );
  await Bun.sleep(IDLE_MS);
  await check(
    "stays up with its containers when nobody is connected",
    async () => [
      (await listed())?.running,
      await outputOf("docker ps --format '{{.Names}}'"),
    ],
    [true, "kept"],
  );

  const runCommand = (script: string, timeoutMs?: number) =>
    runCommandAt({ name, cwd: work }, script, timeoutMs);
  await check(
    "runs a command of the repository with its environment",
    () => runCommand('pwd; echo "[$GH_TOKEN] $GREETING"; exit 3'),
    { ok: false, output: `${work}\n[] a=b c\n` },
  );
  await check(
    "brings a call to the factory with a Host that it accepts",
    async () => {
      const url = `http://${HOST_IN_SANDBOX}:${open.port}/`;
      const { output } = await runCommand(`curl -s ${url}`);
      return [`localhost:${open.port}`, new URL(url).host].includes(output);
    },
    true,
  );
  await check(
    "stops a command that takes too long, but not the containers",
    async () => {
      const { timedOut } = await runCommand("sleep 987", 2000);
      return [
        timedOut,
        await outputOf("pgrep -xa sleep | grep -c 987"),
        await outputOf("docker ps --format '{{.Names}}'"),
      ];
    },
    [true, "0", "kept"],
  );

  await check(
    "stops a command when only its client dies",
    async () => {
      const running = runCommand("echo started; sleep 986");
      await Bun.sleep(2000);
      await killClientOf("sleep 986");
      const { output } = await running;
      return [output, await outputOf("pgrep -xa sleep | grep -c 986")];
    },
    ["started\nthe sandbox could not finish the command", "0"],
  );
  await check(
    "stops what a command started as the administrator",
    async () => {
      await runCommand("sudo -n sleep 985", 2000);
      return outputOf("pgrep -xa sleep | grep -c 985");
    },
    "0",
  );

  await check(
    "shows a folder later, and what is made anew in it",
    async () => {
      const later = join(folder, "later");
      const inner = join(later, "ext");
      mkdirSync(inner, { recursive: true });
      const mounted = await sandbox.mount(name, {
        path: later,
        readOnly: true,
      });
      // 拡張のフォルダは、再開のたびに作り直す。
      rmSync(inner, { recursive: true });
      mkdirSync(inner);
      writeFileSync(join(inner, "a"), "new");
      return [
        mounted,
        await outputOf(`cat ${inner}/a`),
        await exitCodeOf(`touch ${later}/a 2>/dev/null`),
      ];
    },
    [{ ok: true }, "new", 1],
  );

  await check(
    "tells its version and the disk that the VM takes",
    async () => {
      const disk = await tool.disk();
      const taken = disk?.bytesByName.get(name) ?? 0;
      return [
        /^\d+\.\d+\.\d+/.test((await tool.version()).version ?? ""),
        // 中の Docker が、イメージを1つは持っている。
        taken > 1024 ** 2,
        (disk?.totalBytes ?? 0) > taken,
      ];
    },
    [true, true, true],
  );
  const checking = runCommand("sleep 600");
  await Bun.sleep(2000);
  await check(
    "reads its memory and its containers",
    async () => {
      // `kept` は、前の項目が動かしたままにしたコンテナである。
      await inside("docker run --name ended alpine false");
      // ヘルスチェックが通らないものと、まだ1度も流れていないもの。
      await inside(
        "docker run -d --name ill --health-cmd false --health-interval 1s --health-retries 1 alpine sleep 600",
      );
      await inside(
        "docker run -d --name rising --health-cmd true --health-interval 10m alpine sleep 600",
      );
      await Bun.sleep(4000);
      const read = await usage.read(name);
      await inside("docker rm --force ended ill rising");
      return [
        (read?.memory?.total ?? 0) > 1024 ** 3,
        read?.containers?.map((one) => [
          one.name,
          one.state,
          (one.memoryBytes ?? 0) > 0,
        ]),
      ];
    },
    [
      true,
      [
        ["ended", "failed", false],
        ["ill", "unhealthy", true],
        ["kept", "running", true],
        ["rising", "starting", true],
      ],
    ],
  );
  await check("stops", () => sandbox.stop(name), { ok: true });
  const stopped = await checking;
  // リポジトリのコマンドの失敗と取り違えると、エージェントに直させてしまう。
  await check(
    "blames the sandbox for a command that was running when it stopped",
    async () => [stopped.ok, stopped.sandboxFailed],
    [false, true],
  );
  // 途中で切れたコマンドの後始末が、止めた VM を起こし直すので、もう1度止める。
  await check("stops again", () => sandbox.stop(name), { ok: true });
  await check(
    "shows the same folders after it was started again",
    async () => [
      await sandbox.start(name),
      await exitCodeOf(`touch ${outputs}/b`),
      await exitCodeOf(`touch ${run}/b 2>/dev/null`),
      (await listed())?.writable.toSorted(),
      await sandbox.stop(name),
    ],
    [{ ok: true }, 0, 1, [outputs, work].toSorted(), { ok: true }],
  );
  const lost = await runCommandAt({ name: `${name}-none`, cwd: work }, "true");
  await check(
    "blames the sandbox for a command in one that is missing",
    async () => [lost.ok, lost.sandboxFailed],
    [false, true],
  );
  await check(
    "lists it as stopped",
    async () => (await listed())?.running,
    false,
  );
  await check("starts again", () => sandbox.start(name), { ok: true });
  await check(
    "still shows the folder that was shown later",
    () => outputOf(`cat ${join(folder, "later", "ext", "a")}`),
    "new",
  );
  await check(
    "keeps the containers, but does not start them",
    () => outputOf("docker ps -a --format '{{.Names}} {{.State}}'"),
    "kept exited",
  );
  // 通信の決まりは、作ったときに付けただけなので、起こし直した後も残っているかを見る。
  await checkClosed(" after a restart");
  await check(
    "answers that a missing one is removed",
    () => sandbox.remove(`${name}-none`),
    { ok: true },
  );
}

// 道具を入れたひな形を作り、そこから作った VM で、道具が見つかるかを見る。
async function checkTemplates(): Promise<void> {
  const prepared = await templates.prepare();
  await check(
    "makes a template with the tools",
    async () => (prepared.ok ? "made" : prepared.output),
    "made",
  );
  if (!prepared.ok) return;
  await check("finds the template again", () => templates.prepare(), prepared);
  await check(
    "makes a sandbox from the template",
    () =>
      sandbox.create({
        name: toolsName,
        mounts: [{ path: tools, readOnly: false }],
        cpus: 2,
        memoryMib: 2048,
        template: prepared.template,
        hostPort: null,
      }),
    { ok: true },
  );
  // VM が自分で流す `apt-get` と重ならないことを見るので、作った直後に流す。
  await check(
    "lets the setup of a repository use apt-get at once",
    async () =>
      (
        await runCommandAt(
          { name: toolsName, cwd: tools },
          "sudo apt-get -qq update && sudo apt-get install -y -qq libnss3",
        )
      ).ok,
    true,
  );
  const linesOf = async (script: string) =>
    (await runCommandAt({ name: toolsName, cwd: tools }, script)).output
      .trimEnd()
      .split("\n");
  await check(
    "finds the tools in the sandbox",
    () =>
      linesOf(
        `node --version | cut -d. -f1; bun --version; "${process.execPath}" --version; claude --version | cut -d' ' -f1; /bin/zsh -c 'echo zsh'`,
      ),
    ["v24", Bun.version, Bun.version, READ_GUARD_MINIMUM_VERSION, "zsh"],
  );
  writeFileSync(join(tools, "mise.toml"), '[tools]\nnode = "22"\n');
  await check(
    "uses the version that the repository chose",
    () =>
      linesOf(
        "mise install >/dev/null 2>&1; node --version | cut -d. -f1; bash -c 'node --version' | cut -d. -f1",
      ),
    ["v22", "v22"],
  );
}

// 片付けは、1回だけ流す。シグナルと、確かめの終わりの、どちらからも呼ばれる。
let cleaning: Promise<void> | undefined;
function cleanUp(): Promise<void> {
  cleaning ??= (async () => {
    // ひな形を作る VM は、作る側が消す。その終わりを待つ。
    await templatesChecked.catch(() => {});
    // 途中で止めると、作る側の片付けと重なり、先に消されていることがある。消えたかは、一覧だけで決める。
    await Promise.all([cleaner.remove(name), cleaner.remove(toolsName)]);
    const left = await leftBehind();
    if (left === undefined) {
      console.log("FAIL removes them. Could not list them. Look with: sbx ls");
    } else if (left.length > 0) {
      console.log(
        `FAIL removes them. Still there: ${left.join(", ")}. Remove them by hand: sbx rm --force. An afk-template-* may belong to a factory that is making its template now`,
      );
    } else {
      console.log("PASS removes them");
    }
    if (left?.length !== 0) failures.push("removes them");
    const removed = await templateCleaner.removeAll();
    console.log(
      removed.ok
        ? "PASS removes the template"
        : `FAIL removes the template. Remove it by hand: sbx template ls, and sbx template rm for ${name}`,
    );
    if (!removed.ok) failures.push("removes the template");
    await Promise.all([open.stop(true), closed.stop(true)]);
    rmSync(folder, { recursive: true, force: true });
  })();
  return cleaning;
}

for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    stopping = true;
    registry.stopAll();
    void cleanUp().finally(() => process.exit(1));
  });
}

// ひな形を作るのに1分ほどかかるので、並べて流す。
const templatesChecked = checkTemplates();
try {
  await Promise.all([checkAll(), templatesChecked]);
} finally {
  await cleanUp();
}
console.log(
  failures.length === 0
    ? "\nThe real sbx behaves as the factory expects."
    : `\n${failures.length} checks failed.`,
);
process.exitCode = failures.length === 0 ? 0 : 1;
