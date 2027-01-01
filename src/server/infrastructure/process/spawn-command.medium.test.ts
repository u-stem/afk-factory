import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import {
  pidOfTimedOut,
  readPid,
  waitForPid,
} from "@/server/infrastructure/process/pid-file.test-support";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  runCommand,
  runCommandResult,
} from "@/server/infrastructure/process/spawn-command";

// テストの上限。負荷が高くても、すぐ終わるコマンドが間に合う長さにする。
const TIMEOUT_MS = 10_000;
// 期限で諦めることを確かめるテストの上限。遅いコマンドと、出力を持ったまま残る孫のプロセスは、これより十分長く眠る。
const SHORT_TIMEOUT_MS = 1000;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "spawn-command-"));
});

afterEach(() => {
  stopLeftover();
  rmSync(folder, { recursive: true, force: true });
});

// コマンドが `leftover` に書いた、背景のプロセスを止める。テストの実行の後に残さないため。
// 期限が効いていれば、もう止まっているので、ESRCH は無視する。
function stopLeftover(): void {
  // 書く途中で止まったファイルは、空か不完全なままになる。0 を渡すと自分のプロセスグループに届くので、pid と読めなければ何もしない。
  const pid = readPid(join(folder, "leftover"));
  if (pid === undefined) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if (!isNoSuchProcess(error)) throw error;
  }
}

function isNoSuchProcess(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ESRCH";
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (isNoSuchProcess(error)) return false;
    throw error;
  }
}

// プロセスが、最長 `waitMs` ミリ秒のうちに消えるかを返す。
// 止めた直後のプロセスは、親に回収されるまで(ゾンビの間)シグナル 0 に応えるので、少しの間だけ待つ。
async function disappearsWithin(pid: number, waitMs: number): Promise<boolean> {
  const giveUpAt = Date.now() + waitMs;
  while (isRunning(pid)) {
    if (Date.now() >= giveUpAt) return false;
    await Bun.sleep(10);
  }
  return true;
}

// 一時フォルダに、本文を実行するスクリプトを置き、そのパスを返す。
function script(body: string): string {
  const path = join(folder, "command");
  placeFakeCommand(path, body);
  return path;
}

function run(
  command: string,
  options: { env?: Record<string, string>; timeoutMs?: number } = {},
) {
  return runCommand([command], {
    cwd: folder,
    env: options.env ?? { PATH: process.env.PATH ?? "" },
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
  });
}

// 標準出力を持ったままの孫のプロセス `child` を背景に残して、すぐ終わるコマンドの本文。
function leavingChild(child: string): string {
  return [`${child} &`, `echo $! > "${folder}/leftover"`, "echo done"].join(
    "\n",
  );
}

describe("runCommand", () => {
  test("returns the exit code and both outputs of the command", async () => {
    const command = script("echo out\necho err >&2\nexit 3");

    expect(await run(command)).toEqual({
      exitCode: 3,
      stdout: "out\n",
      stderr: "err\n",
    });
  });

  test("passes the arguments without a shell", async () => {
    const command = script(`printf '%s\\n' "$@"`);

    const outcome = await runCommand([command, "a b", "$HOME"], {
      cwd: folder,
      env: {},
      timeoutMs: TIMEOUT_MS,
    });

    expect(outcome?.stdout).toBe("a b\n$HOME\n");
  });

  test("runs the command in the given folder", async () => {
    const command = script("pwd -P");

    expect((await run(command))?.stdout).toBe(`${realpathSync(folder)}\n`);
  });

  test("gives the command only the given environment", async () => {
    const command = script(`printf '%s|%s' "$ONLY" "\${HOME-unset}"`);

    expect((await run(command, { env: { ONLY: "1" } }))?.stdout).toBe(
      "1|unset",
    );
  });

  test("gives the command the given input", async () => {
    const outcome = await runCommand(["cat"], {
      cwd: folder,
      env: { PATH: process.env.PATH ?? "" },
      timeoutMs: TIMEOUT_MS,
      stdin: "hello\n",
    });

    expect(outcome?.stdout).toBe("hello\n");
  });

  test("gives the command no input by default", async () => {
    expect((await run("cat"))?.stdout).toBe("");
  });

  test("returns undefined when the command does not finish in time", async () => {
    // exec にして、止めたシェルの代わりに孫のプロセスが残らないようにする。
    const command = script("exec sleep 5");

    expect(await run(command, { timeoutMs: SHORT_TIMEOUT_MS })).toBeUndefined();
  });

  test("returns undefined when the command cannot start", async () => {
    expect(await run(join(folder, "missing"))).toBeUndefined();
  });

  test("gives up when a leftover child keeps the output open", async () => {
    // コマンドはすぐに終わるが、背景の sleep が標準出力を2秒持ち続ける。
    // 上限がコマンドの終わりにしかかからなければ、2秒後に結果が返り、このテストは落ちる。
    const command = script(leavingChild("sleep 2"));

    expect(await run(command, { timeoutMs: SHORT_TIMEOUT_MS })).toBeUndefined();
  });

  test("stops the leftover children when it gives up", async () => {
    // 背景の sleep は、標準出力を持ったまま60秒眠る。
    // 期限でプロセスグループごと止まれば、60秒を待たずに消える。止めなければ、テストの上限を超えて落ちる。
    const command = script(leavingChild("sleep 60"));

    const leftover = await pidOfTimedOut(
      join(folder, "leftover"),
      SHORT_TIMEOUT_MS,
      (timeoutMs) => run(command, { timeoutMs }),
    );

    expect(await disappearsWithin(leftover, 3000)).toBe(true);
  });

  test("stops the background children once the command has finished", async () => {
    // 背景の sleep は出力を閉じるので、結果は読める。止めなければ、5秒残る。
    const command = script(leavingChild("sleep 5 >/dev/null 2>&1"));

    await run(command);
    const leftover = await waitForPid(join(folder, "leftover"));

    expect(await disappearsWithin(leftover, 3000)).toBe(true);
  });

  test("gives up when a child that left the process group keeps the output open", async () => {
    // 子が自分で別のセッションに移ると、期限の時点でプロセスグループには誰も残らない。
    // macOS と Linux の両方にある perl で、setsid を呼ぶ。
    const command = script(
      leavingChild("perl -MPOSIX -e 'POSIX::setsid(); sleep 2'"),
    );

    expect(await run(command, { timeoutMs: SHORT_TIMEOUT_MS })).toBeUndefined();
  });

  test("returns undefined when the registry stops every process", async () => {
    const registry = createProcessRegistry();
    const command = script("exec sleep 5");

    const pending = runCommand([command], {
      cwd: folder,
      env: { PATH: process.env.PATH ?? "" },
      timeoutMs: 10_000,
      registry,
    });
    registry.stopAll();

    expect(await pending).toBeUndefined();
  });

  test("counts a running command as active work in the registry", async () => {
    const registry = createProcessRegistry();
    const command = script("exec sleep 5");

    const pending = runCommand([command], {
      cwd: folder,
      env: { PATH: process.env.PATH ?? "" },
      timeoutMs: 10_000,
      registry,
    });
    const during = registry.activeCount();
    registry.stopAll();
    await pending;

    expect(during).toBe(1);
  });

  test("counts no command in the registry once the command ended", async () => {
    const registry = createProcessRegistry();
    const command = script("exit 0");

    await runCommand([command], {
      cwd: folder,
      env: { PATH: process.env.PATH ?? "" },
      timeoutMs: 10_000,
      registry,
    });

    expect(registry.activeCount()).toBe(0);
  });

  test("returns undefined at once for a command started after the registry stopped", async () => {
    const registry = createProcessRegistry();
    registry.stopAll();
    const command = script("exec sleep 5");

    const outcome = await runCommand([command], {
      cwd: folder,
      env: { PATH: process.env.PATH ?? "" },
      timeoutMs: 10_000,
      registry,
    });

    expect(outcome).toBeUndefined();
  });

  test("stops the command when the signal is aborted", async () => {
    const controller = new AbortController();
    const pending = runCommand(["/bin/sleep", "5"], {
      cwd: folder,
      env: {},
      timeoutMs: 10_000,
      signal: controller.signal,
    });

    controller.abort();

    expect(await pending).toBeUndefined();
  });

  test("stops at once when the signal was aborted before the start", async () => {
    const controller = new AbortController();
    controller.abort();

    const outcome = await runCommand(["/bin/sleep", "5"], {
      cwd: folder,
      env: {},
      timeoutMs: 10_000,
      signal: controller.signal,
    });

    expect(outcome).toBeUndefined();
  });

  test("stops the process group when the registry stops every process", async () => {
    const registry = createProcessRegistry();
    // 背景の sleep を残してから眠る。止めるのがコマンドだけなら、背景の sleep は60秒残る。
    // 時間切れでも消えるので、登録で止まらなければテストの上限を超えて落ちるよう、時間切れも60秒にする。
    const command = script(
      ["sleep 60 &", `echo $! > "${folder}/leftover"`, "exec sleep 60"].join(
        "\n",
      ),
    );
    const pending = runCommand([command], {
      cwd: folder,
      env: { PATH: process.env.PATH ?? "" },
      timeoutMs: 60_000,
      registry,
    });
    // pid を書き終えるまで待つ。書く途中で止めると、ファイルが空のまま残るため。
    const leftover = await waitForPid(join(folder, "leftover"));

    registry.stopAll();
    await pending;

    expect(await disappearsWithin(leftover, 3000)).toBe(true);
  });
});

describe("runCommandResult", () => {
  test("tells that the command could not start", async () => {
    const result = await runCommandResult([join(folder, "missing")], {
      cwd: folder,
      env: {},
      timeoutMs: TIMEOUT_MS,
    });

    expect(result).toBe("not_started");
  });

  test("tells that the command was stopped at the deadline", async () => {
    // exec にして、止めたシェルの代わりに sleep が残らないようにする。
    const result = await runCommandResult(["/bin/sh", "-c", "exec sleep 5"], {
      cwd: folder,
      env: {},
      timeoutMs: SHORT_TIMEOUT_MS,
    });

    expect(result).toBe("stopped");
  });

  test("returns the outcome of a finished command", async () => {
    const result = await runCommandResult(["/bin/sh", "-c", "echo hi"], {
      cwd: folder,
      env: {},
      timeoutMs: TIMEOUT_MS,
    });

    expect(result).toEqual({ exitCode: 0, stdout: "hi\n", stderr: "" });
  });

  test("stops the command when reading its output throws", async () => {
    let pid = 0;
    const registry = createProcessRegistry({
      // 起動した子の pid を知るための置き場。後片付けのため、ファイルにも書く。
      ledger: {
        record: (child) => {
          pid = child;
          writeFileSync(join(folder, "leftover"), `${child}\n`);
          return () => undefined;
        },
      },
    });
    const reading = spyOn(Response.prototype, "text").mockImplementation(() =>
      Promise.reject(new Error("the pipe broke")),
    );
    try {
      await runCommandResult(["/bin/sh", "-c", "exec sleep 30"], {
        cwd: folder,
        env: {},
        timeoutMs: TIMEOUT_MS,
        registry,
      }).catch(() => undefined);
    } finally {
      reading.mockRestore();
    }

    expect(await disappearsWithin(pid, 3000)).toBe(true);
  });
});

describe("runCommandResult with a cap on the standard output", () => {
  // 標準出力に `bytes` バイトを出し、そのまま長く眠るコマンド。止められなければ、期限まで返らない。
  function printingThenSleeping(bytes: number) {
    return [
      "/bin/sh",
      "-c",
      `head -c ${bytes} /dev/zero | tr '\\0' 'x'; exec sleep 30`,
    ];
  }

  test("returns the output that fits in the cap", async () => {
    const result = await runCommandResult(["/bin/sh", "-c", "echo hi"], {
      cwd: folder,
      env: {},
      timeoutMs: TIMEOUT_MS,
      maxStdoutBytes: 1024,
    });

    expect(result).toEqual({ exitCode: 0, stdout: "hi\n", stderr: "" });
  });

  test("returns the output that is exactly as large as the cap", async () => {
    const result = await runCommandResult(["/bin/sh", "-c", "printf abc"], {
      cwd: folder,
      env: {},
      timeoutMs: TIMEOUT_MS,
      maxStdoutBytes: 3,
    });

    expect(result).toEqual({ exitCode: 0, stdout: "abc", stderr: "" });
  });

  test("does not report the output that is too large as a stop at the deadline", async () => {
    const result = await runCommandResult(printingThenSleeping(5000), {
      cwd: folder,
      env: { PATH: process.env.PATH ?? "" },
      timeoutMs: TIMEOUT_MS,
      maxStdoutBytes: 1000,
    });

    expect(result).not.toBe("stopped");
  });

  test("stops the command that prints more than the cap", async () => {
    const started = Date.now();

    const result = await runCommandResult(printingThenSleeping(5000), {
      cwd: folder,
      env: { PATH: process.env.PATH ?? "" },
      timeoutMs: TIMEOUT_MS,
      maxStdoutBytes: 1000,
    });

    expect([result, Date.now() - started < SHORT_TIMEOUT_MS * 3]).toEqual([
      "too_large",
      true,
    ]);
  });
});

describe("runCommandResult that keeps only the ends of the outputs", () => {
  function runKeeping(command: string, keptSideBytes: number) {
    return runCommandResult(["/bin/sh", "-c", command], {
      cwd: folder,
      env: { PATH: process.env.PATH ?? "" },
      timeoutMs: TIMEOUT_MS,
      keptSideBytes,
    });
  }

  test("returns the whole output that fits in the two sides", async () => {
    expect(await runKeeping("printf abcdef", 3)).toEqual({
      exitCode: 0,
      stdout: "abcdef",
      stderr: "",
    });
  });

  test("drops the middle of a longer standard output", async () => {
    expect(await runKeeping("printf abcdefg", 3)).toEqual({
      exitCode: 0,
      stdout: "abc\nefg",
      stderr: "",
    });
  });

  test("drops the middle of a longer standard error", async () => {
    expect(await runKeeping("printf abcdefg >&2", 3)).toEqual({
      exitCode: 0,
      stdout: "",
      stderr: "abc\nefg",
    });
  });

  test("does not hold the part that it drops in memory", async () => {
    const before = process.memoryUsage().rss;

    await runKeeping("yes 0123456789 | head -c 400000000", 1024);

    // 全部を持つと、出力の大きさ(400 MB)より多く増える。
    const grownMb = (process.memoryUsage().rss - before) / 1_000_000;
    expect(grownMb).toBeLessThan(200);
  });

  test("keeps the ends of an output that comes in many pieces", async () => {
    const command =
      "printf start; for i in 1 2 3 4 5; do printf '....'; sleep 0.01; done; printf end";

    expect(await runKeeping(command, 5)).toEqual({
      exitCode: 0,
      stdout: "start\n..end",
      stderr: "",
    });
  });
});
