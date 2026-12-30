import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runCommandResult } from "@/server/infrastructure/process/spawn-command";
import { placeFakeSbx } from "@/server/infrastructure/sandbox/fake-sbx.test-support";
import { enterSandbox } from "@/server/infrastructure/sandbox/sandbox-process";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "sandbox-process-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function enter(script: string, env: Record<string, string> = {}) {
  return enterSandbox(
    {
      command: placeFakeSbx(folder, "afk-1"),
      env: { HOME: "/home/me", TOKEN: "x" },
    },
    { name: "afk-1", cwd: folder, env },
    ["/bin/sh", "-c", script],
  );
}

const run = (inside: ReturnType<typeof enter>, timeoutMs = 10_000) =>
  runCommandResult(inside.argv, { cwd: folder, env: inside.env, timeoutMs });

const envFileOf = (inside: ReturnType<typeof enter>) =>
  inside.argv[inside.argv.indexOf("--env-file") + 1] ?? "";

async function isGone(pidFile: string): Promise<boolean> {
  const pid = Number(readFileSync(pidFile, "utf8"));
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

describe("enterSandbox", () => {
  test("runs the command in the folder of the work", async () => {
    const result = await run(enter("pwd -P"));

    expect(result).toMatchObject({ stdout: `${realpathSync(folder)}\n` });
  });

  test("passes the output and the exit code on", async () => {
    expect(await run(enter("echo out; echo err >&2; exit 7"))).toEqual({
      exitCode: 7,
      stdout: "out\n",
      stderr: "err\n",
    });
  });

  test("gives the command its environment", async () => {
    const result = await run(enter('echo "$NAME"', { NAME: "a=b" }));

    expect(result).toMatchObject({ stdout: "a=b\n" });
  });

  // 引数は、同じ Mac のほかのプロセスから見えるため。
  test("keeps the values out of the arguments", () => {
    expect(enter("true", { NAME: "value-1" }).argv.join(" ")).not.toContain(
      "value-1",
    );
  });

  test("keeps the values from other users of the Mac", () => {
    const inside = enter("true", { NAME: "value-1" });

    expect(statSync(envFileOf(inside)).mode & 0o777).toBe(0o600);
  });

  test("removes the file with the values", () => {
    const inside = enter("true", { NAME: "value-1" });

    inside.dispose();

    expect(existsSync(envFileOf(inside))).toBe(false);
  });

  // 1行に1つしか書けないので、続きの行が、別の変数として読まれる。
  test("refuses a value with a line break", () => {
    expect(() => enter("true", { NAME: "a\nOTHER=b" })).toThrow("line break");
  });

  test("does not pass the environment of the server on", () => {
    expect(enter("true").env).toEqual({ HOME: "/home/me" });
  });

  test("stops what a finished command left behind", async () => {
    const pidFile = join(folder, "left");

    await run(enter(`sleep 60 >/dev/null 2>&1 & echo $! > "${pidFile}"`));

    expect(await isGone(pidFile)).toBe(true);
  });

  // `sbx` を止めても、VM の中のコマンドは残るため。
  test("stops the command inside when its caller gave up", async () => {
    const pidFile = join(folder, "inside");
    const inside = enter(`echo $$ > "${pidFile}"; exec sleep 60`);
    const running = run(inside, 60_000);
    while (!existsSync(pidFile)) await Bun.sleep(5);

    await inside.stop();

    expect(await isGone(pidFile)).toBe(true);
    await running;
  });
});
