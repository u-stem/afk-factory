import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";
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
    env: { PATH: process.env.PATH ?? "", ...env },
  }).run(folder, command, timeoutMs, new AbortController().signal);
}

// 番号のプロセスが、少しの間に消えるか。止める合図を送ってから、消えるまでに間がある。
async function isGone(pid: number): Promise<boolean> {
  for (let tries = 0; tries < 200; tries += 1) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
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
      env: { PATH: process.env.PATH ?? "", BASE: "1" },
    }).run(
      folder,
      `printf '%s|%s' "$BASE" "$EXTRA"`,
      TIMEOUT_MS,
      new AbortController().signal,
      { EXTRA: "2" },
    );

    expect(result.output).toBe("1|2");
  });

  test("does not call a command that could not start timed out", async () => {
    const result = await createShellCommandRunner({ env: {} }).run(
      join(folder, "missing"),
      "true",
      TIMEOUT_MS,
      new AbortController().signal,
    );

    expect([result.ok, result.timedOut]).toEqual([false, undefined]);
  });

  test.each([
    ["does not finish in time", false],
    ["is stopped", true],
  ])("leaves no child process when a command %s", async (_case, aborts) => {
    const controller = new AbortController();
    const pidFile = join(folder, "pid");
    const pending = createShellCommandRunner({
      env: { PATH: process.env.PATH ?? "" },
    }).run(
      folder,
      `sleep 60 & echo $! > ${pidFile}; wait`,
      // 時間切れでも子は消える。合図で止まらなければ、テストの上限を超えて落ちるよう、時間切れを長くする。
      aborts ? 60_000 : SHORT_TIMEOUT_MS,
      controller.signal,
    );
    // 子の番号が書かれるまで待ってから、止める。
    let pid = Number.NaN;
    while (!(pid > 0)) {
      await Bun.sleep(10);
      if (await Bun.file(pidFile).exists()) {
        pid = Number.parseInt(await Bun.file(pidFile).text(), 10);
      }
    }
    if (aborts) controller.abort();
    await pending;

    expect(await isGone(pid)).toBe(true);
  });

  test("stops the command when the registry stops every process", async () => {
    const registry = createProcessRegistry();
    const runner = createShellCommandRunner({
      env: { PATH: process.env.PATH ?? "" },
      registry,
    });

    const pending = runner.run(
      folder,
      "exec sleep 5",
      10_000,
      new AbortController().signal,
    );
    registry.stopAll();

    expect((await pending).ok).toBe(false);
  });

  test("reports a stopped command", async () => {
    const controller = new AbortController();
    const pending = createShellCommandRunner({
      env: { PATH: process.env.PATH ?? "" },
    }).run(folder, "exec sleep 5", 10_000, controller.signal);

    controller.abort();

    expect(await pending).toEqual({ ok: false, output: "command was stopped" });
  });
});
