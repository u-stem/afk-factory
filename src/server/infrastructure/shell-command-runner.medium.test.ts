import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ON_MAC } from "@/server/domain/run-place";
import { NO_CONFINEMENT } from "@/server/infrastructure/confinement/confinement.test-support";
import {
  pidOfTimedOut,
  waitForPid,
} from "@/server/infrastructure/process/pid-file.test-support";
import {
  createProcessRegistry,
  type ProcessRegistry,
} from "@/server/infrastructure/process/process-registry";
import { placeFakeSbx } from "@/server/infrastructure/sandbox/fake-sbx.test-support";
import { createShellCommandRunner } from "@/server/infrastructure/shell-command-runner";

// テストの上限。負荷が高くても、すぐ終わるコマンドが間に合う長さにする。
const TIMEOUT_MS = 10_000;
// 期限で諦めることを確かめるテストの上限。
const SHORT_TIMEOUT_MS = 1000;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "shell-command-runner-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function runShell(
  command: string,
  env: Record<string, string> = {},
  timeoutMs = TIMEOUT_MS,
) {
  return createShellCommandRunner({
    confinement: NO_CONFINEMENT,
    env: { PATH: process.env.PATH ?? "", ...env },
  }).run(folder, command, timeoutMs, new AbortController().signal, {
    place: ON_MAC,
  });
}

// VM の代わりに、偽の sbx が、この Mac で動かす。
function runInSandbox(
  command: string,
  options: {
    timeoutMs?: number;
    env?: Record<string, string>;
    registry?: ProcessRegistry;
    /** `sbx` のパス。省くと、偽の `sbx`。 */
    sbx?: string;
  } = {},
) {
  return createShellCommandRunner({
    confinement: NO_CONFINEMENT,
    env: { ON_MAC: "1" },
    ...(options.registry === undefined ? {} : { registry: options.registry }),
    sandbox: {
      command: options.sbx ?? placeFakeSbx(folder, "afk-1"),
      env: {},
      log: () => {},
      commandEnv: { IN_SANDBOX: "1" },
    },
  }).run(
    folder,
    command,
    options.timeoutMs ?? TIMEOUT_MS,
    new AbortController().signal,
    { place: { kind: "sandbox", name: "afk-1" }, env: options.env ?? {} },
  );
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// 番号のプロセスが、少しの間に消えるか。止める合図を送ってから、消えるまでに間がある。
async function isGone(pid: number): Promise<boolean> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (!isAlive(pid)) return true;
    await Bun.sleep(10);
  }
  return false;
}

describe("createShellCommandRunner", () => {
  test("reports a command that succeeds", async () => {
    expect(await runShell("echo ok")).toEqual({ ok: true, output: "ok\n" });
  });

  test("reports a command that fails", async () => {
    expect(await runShell("echo broken; exit 2")).toEqual({
      ok: false,
      output: "broken\n",
    });
  });

  test("passes the command through the shell", async () => {
    expect((await runShell("echo a && echo b | tr b c")).output).toBe("a\nc\n");
  });

  test("puts the standard error after the standard output", async () => {
    expect((await runShell("echo err >&2; echo out")).output).toBe(
      "out\nerr\n",
    );
  });

  test("keeps only the last 8000 characters of the output", async () => {
    const command = "printf 'a%.0s' $(seq 100); printf 'b%.0s' $(seq 8000)";

    expect((await runShell(command)).output).toBe("b".repeat(8000));
  });

  test("does not hold a very long output in memory", async () => {
    const before = process.memoryUsage().rss;

    const { output } = await runShell("yes 0123456789 | head -c 400000000", {
      PATH: process.env.PATH ?? "",
    });

    // 全部を持つと、出力の大きさ(400 MB)より多く増える。
    const grownMb = (process.memoryUsage().rss - before) / 1_000_000;
    expect([output.length, grownMb < 200]).toEqual([8000, true]);
  });

  test("runs the command in the given folder", async () => {
    expect((await runShell("pwd -P")).output).toBe(`${realpathSync(folder)}\n`);
  });

  test("gives the command only the given environment", async () => {
    const command = `printf '%s|%s' "$EXTRA" "\${HOME-unset}"`;

    expect((await runShell(command, { EXTRA: "1" })).output).toBe("1|unset");
  });

  test("runs the command at a lower priority than the server", async () => {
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

    const { output } = await runShell("/bin/ps -o nice= -p $$");

    expect(Number(output)).toBe(Math.min(own + 10, 20));
  });

  test("reports a command that does not finish in time", async () => {
    expect(await runShell("exec sleep 5", {}, SHORT_TIMEOUT_MS)).toEqual({
      ok: false,
      output: "command did not finish within 1000 ms",
      timedOut: true,
    });
  });

  test("adds the environment of one command", async () => {
    const result = await createShellCommandRunner({
      confinement: NO_CONFINEMENT,
      env: { PATH: process.env.PATH ?? "", BASE: "1" },
    }).run(
      folder,
      `printf '%s|%s' "$BASE" "$EXTRA"`,
      TIMEOUT_MS,
      new AbortController().signal,
      { place: ON_MAC, env: { EXTRA: "2" } },
    );

    expect(result.output).toBe("1|2");
  });

  test("tells a command that could not start from a slow one", async () => {
    const result = await createShellCommandRunner({
      confinement: NO_CONFINEMENT,
      env: {},
    }).run(
      join(folder, "missing"),
      "true",
      TIMEOUT_MS,
      new AbortController().signal,
      { place: ON_MAC },
    );

    expect(result).toEqual({ ok: false, output: "command could not start" });
  });

  test("leaves no child process when a command does not finish in time", async () => {
    const pidFile = join(folder, "pid");

    const pid = await pidOfTimedOut(pidFile, SHORT_TIMEOUT_MS, (timeoutMs) =>
      runShell(`sleep 60 & echo $! > ${pidFile}; wait`, {}, timeoutMs),
    );

    expect(await isGone(pid)).toBe(true);
  });

  test("leaves no child process when a command is stopped", async () => {
    const controller = new AbortController();
    const pidFile = join(folder, "pid");
    const pending = createShellCommandRunner({
      confinement: NO_CONFINEMENT,
      env: { PATH: process.env.PATH ?? "" },
    }).run(
      folder,
      `sleep 60 & echo $! > ${pidFile}; wait`,
      // 時間切れでも子は消える。合図で止まらなければ、テストの上限を超えて落ちるよう、時間切れを長くする。
      60_000,
      controller.signal,
      { place: ON_MAC },
    );
    // 子の番号が書かれるまで待ってから、止める。
    const pid = await waitForPid(pidFile, TIMEOUT_MS);
    controller.abort();
    await pending;

    expect(await isGone(pid)).toBe(true);
  });

  test("stops the command when the registry stops every process", async () => {
    const registry = createProcessRegistry();
    const runner = createShellCommandRunner({
      confinement: NO_CONFINEMENT,
      env: { PATH: process.env.PATH ?? "" },
      registry,
    });

    const pending = runner.run(
      folder,
      "exec sleep 5",
      10_000,
      new AbortController().signal,
      { place: ON_MAC },
    );
    registry.stopAll();

    expect((await pending).ok).toBe(false);
  });

  test("reports a stopped command", async () => {
    const controller = new AbortController();
    const pending = createShellCommandRunner({
      confinement: NO_CONFINEMENT,
      env: { PATH: process.env.PATH ?? "" },
    }).run(folder, "exec sleep 5", 10_000, controller.signal, {
      place: ON_MAC,
    });

    controller.abort();

    expect(await pending).toEqual({ ok: false, output: "command was stopped" });
  });
});

describe("createShellCommandRunner in a sandbox", () => {
  test("runs the command in the sandbox of the run", async () => {
    await runInSandbox("true");

    expect(readFileSync(join(folder, "sbx-calls"), "utf8")).toContain(
      " afk-1 ",
    );
  });

  test("reports the output and the failure of the command", async () => {
    expect(await runInSandbox("echo broken; exit 2")).toEqual({
      ok: false,
      output: "broken\n",
    });
  });

  test("gives the command the environment for sandboxes only", async () => {
    const command = `printf '%s|%s' "$IN_SANDBOX" "\${ON_MAC-unset}"`;

    expect((await runInSandbox(command)).output).toBe("1|unset");
  });

  test("adds the environment of the call", async () => {
    const result = await runInSandbox('echo "$EXTRA"', {
      env: { EXTRA: "one" },
    });

    expect(result.output).toBe("one\n");
  });

  test("stops the command inside when the time is up", async () => {
    const pidFile = join(folder, "inside");

    const pid = await pidOfTimedOut(pidFile, SHORT_TIMEOUT_MS, (timeoutMs) =>
      runInSandbox(`echo $$ > "${pidFile}"; exec sleep 60`, { timeoutMs }),
    );

    expect(await isGone(pid)).toBe(true);
  });

  // `sbx` だけが落ちると、中のコマンドは動き続ける。
  test("stops the command inside when sbx dies", async () => {
    const pidFile = join(folder, "inside");
    const running = runInSandbox(
      `echo started; echo $$ > "${pidFile}"; exec sleep 60 >/dev/null 2>&1`,
    );
    while (!existsSync(pidFile)) await Bun.sleep(5);

    const group = Number(readFileSync(join(folder, "sbx-group"), "utf8"));
    process.kill(-group, "SIGKILL");
    const result = await running;

    expect([
      await isGone(Number(readFileSync(pidFile, "utf8"))),
      result,
    ]).toEqual([
      true,
      {
        ok: false,
        output: "started\nthe sandbox could not finish the command",
        sandboxFailed: true,
      },
    ]);
  });

  // サーバーは、止めると決めたら、待たずに終わる。待ちの先で止めるのでは、間に合わない。
  test("stops the command inside without waiting when the server ends", async () => {
    const pidFile = join(folder, "inside");
    const registry = createProcessRegistry();
    const running = runInSandbox(`echo $$ > "${pidFile}"; exec sleep 60`, {
      registry,
    });
    while (!existsSync(pidFile)) await Bun.sleep(5);
    const pid = Number(readFileSync(pidFile, "utf8"));

    registry.stopAll();
    // 待ちの先へ進ませないよう、`await` を使わずに見る。
    let gone = false;
    for (let tries = 0; tries < 500 && !gone; tries += 1) {
      Bun.sleepSync(10);
      gone = !isAlive(pid);
    }

    expect(gone).toBe(true);
    await running;
  });

  // 起動のときにはあった `sbx` が、後で消されたとき。エージェントには直せない。
  test("blames the sandbox when sbx has gone", async () => {
    const result = await runInSandbox("true", { sbx: join(folder, "gone") });

    expect(result).toEqual({
      ok: false,
      output: "command could not start",
      sandboxFailed: true,
    });
  });

  // 黙って Mac で動かすと、閉じ込めたはずの作業が、外で動くため。
  test("runs nothing when the sandboxes cannot be used", async () => {
    const result = await createShellCommandRunner({
      confinement: NO_CONFINEMENT,
      env: { PATH: "/usr/bin:/bin" },
    }).run(
      folder,
      `touch "${folder}/ran"`,
      TIMEOUT_MS,
      new AbortController().signal,
      { place: { kind: "sandbox", name: "afk-1" } },
    );

    expect([result, existsSync(join(folder, "ran"))]).toEqual([
      {
        ok: false,
        output: "the sandbox is not available: sbx is not installed",
        sandboxFailed: true,
      },
      false,
    ]);
  });
});

describe("a command that runs in the confinement", () => {
  // 囲いの代わりに、渡された作業のフォルダを環境変数に入れて、そのまま動かす。
  const run = (command: string, env?: Record<string, string>) =>
    createShellCommandRunner({
      env: { PATH: process.env.PATH ?? "", CACHE: "mine" },
      confinement: {
        wrap: ({ worktree }, argv) => [
          "/usr/bin/env",
          `WRAPPED=${worktree}`,
          ...argv,
        ],
        env: ({ home }) => ({ CACHE: `${home}/cache` }),
      },
    }).run(folder, command, TIMEOUT_MS, new AbortController().signal, {
      place: {
        kind: "confined",
        paths: {
          worktree: "/w",
          clone: "/c",
          home: "/h",
          outputs: "/data/out",
          runFolders: [],
        },
      },
      env,
    });

  test("is wrapped with the paths of the run", async () => {
    expect((await run('printf %s "$WRAPPED"')).output).toBe("/w");
  });

  test("uses the caches of the confinement", async () => {
    expect((await run('printf %s "$CACHE"')).output).toBe("/h/cache");
  });

  test("gets the variables that are added for the command", async () => {
    expect((await run('printf %s "$MORE"', { MORE: "1" })).output).toBe("1");
  });

  test("fails with the output when the command fails", async () => {
    expect(await run("echo broken; exit 1")).toEqual({
      ok: false,
      output: "broken\n",
    });
  });
});
