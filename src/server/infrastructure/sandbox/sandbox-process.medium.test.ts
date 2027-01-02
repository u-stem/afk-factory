import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { waitForPid } from "@/server/infrastructure/process/pid-file.test-support";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";
import { placeFakeSbx } from "@/server/infrastructure/sandbox/fake-sbx.test-support";
import {
  enterSandbox,
  type SandboxProcess,
} from "@/server/infrastructure/sandbox/sandbox-process";

let folder: string;
let logged: string[];
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "sandbox-process-"));
  logged = [];
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function enter(
  script: string,
  env: Record<string, string> = {},
  command = placeFakeSbx(folder, "afk-1"),
): SandboxProcess {
  const inside = enterSandbox(
    {
      command,
      env: { HOME: "/home/me", TOKEN: "x" },
      log: (message) => logged.push(message),
    },
    { name: "afk-1", cwd: folder, env },
    ["/bin/sh", "-c", script],
  );
  if ("problem" in inside) throw new Error(inside.problem);
  return inside;
}

const run = (inside: SandboxProcess) =>
  runCommandResult(inside.argv, {
    cwd: folder,
    env: inside.env,
    stdin: inside.stdin,
    timeoutMs: 60_000,
  });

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

  // リポジトリの `mise.toml` に従って、道具の版を選ばせるため。
  test("looks for the tools of mise first", async () => {
    const result = await run(enter('echo "$PATH"', { HOME: "/home/agent" }));

    expect(result).toMatchObject({
      stdout: expect.stringMatching(
        /^\/home\/agent\/\.local\/share\/mise\/shims:.*:\/bin\n$/,
      ),
    });
  });

  // 引数は、同じ Mac のほかのプロセスから見えるため。
  test("keeps the values out of the arguments", () => {
    expect(enter("true", { NAME: "value-1" }).argv.join(" ")).not.toContain(
      "value-1",
    );
  });

  // 1行に1つしか書けないので、続きの行が、別の変数として読まれる。
  test("refuses a value with a line break", () => {
    const entry = { command: "sbx", env: {}, log: () => {} };
    const target = { name: "afk-1", cwd: folder, env: { NAME: "a\nOTHER=b" } };

    expect(enterSandbox(entry, target, ["true"])).toEqual({
      problem: "the value of NAME has a line break",
    });
  });

  test("says why when there are no sandboxes on this Mac", () => {
    const target = { name: "afk-1", cwd: folder, env: {} };

    expect(enterSandbox(undefined, target, ["true"])).toEqual({
      problem: "the sandbox is not available: sbx is not installed",
    });
  });

  test("does not pass the environment of the server on", () => {
    expect(enter("true").env).toEqual({ HOME: "/home/me" });
  });

  test("stops what a finished command left behind", async () => {
    const pidFile = join(folder, "left");

    await run(enter(`sleep 60 >/dev/null 2>&1 & echo $! > "${pidFile}"`));

    expect(await isGone(pidFile)).toBe(true);
  });
});

describe("closing a command in a sandbox", () => {
  // 失敗したコマンドと、`sbx` が落ちたことを、取り違えないため。
  test("tells that a failed command ended by itself", async () => {
    const inside = enter("exit 125");
    await run(inside);

    expect(await inside.close()).toBe(true);
  });

  test("leaves no file behind when the command ended by itself", async () => {
    const inside = enter("true");
    await run(inside);

    await inside.close();

    expect(
      readdirSync(folder).filter((name) => name.startsWith("afk-")),
    ).toEqual([]);
  });

  // `sbx` を止めても、VM の中のコマンドは残るため。
  test("stops the command inside and tells that it was cut", async () => {
    const pidFile = join(folder, "inside");
    const inside = enter(`echo $$ > "${pidFile}"; exec sleep 60`);
    const running = run(inside);
    await waitForPid(pidFile);

    const ended = await inside.close();

    expect([ended, await isGone(pidFile)]).toEqual([false, true]);
    await running;
  });

  // 止めた後に、遅れて始まったコマンドが、次の起動と重なるため。
  test("keeps a command that has not started from starting", async () => {
    const inside = enter(`touch "${folder}/ran"`);

    const ended = await inside.close();
    await run(inside);

    expect([ended, existsSync(join(folder, "ran"))]).toEqual([false, false]);
  });

  test("stops the command only once", async () => {
    const inside = enter("true");

    await Promise.all([inside.close(), inside.close()]);

    expect(
      readFileSync(join(folder, "sbx-calls"), "utf8").match(/ afk-close /g),
    ).toHaveLength(1);
  });

  // `sudo` で始まったプロセスは、ふつうの利用者には止められない。
  test("stops the command as the administrator", async () => {
    await enter("true").close();

    expect(readFileSync(join(folder, "sbx-calls"), "utf8")).toContain(
      "--user root afk-1",
    );
  });

  test("records that it could not ask the sandbox", async () => {
    const broken = join(folder, "broken-sbx");
    writeFileSync(broken, "#!/bin/sh\necho no daemon >&2\nexit 125\n", {
      mode: 0o755,
    });

    const ended = await enter("true", {}, broken).close();

    expect([ended, logged]).toEqual([
      false,
      [
        "Could not confirm that a command in the sandbox afk-1 has stopped (exit code 125: no daemon)",
      ],
    ]);
  });

  test("records that sbx could not start", async () => {
    await enter("true", {}, join(folder, "missing")).close();

    expect(logged).toEqual([
      "Could not confirm that a command in the sandbox afk-1 has stopped (not_started)",
    ]);
  });
});
