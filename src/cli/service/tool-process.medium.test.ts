import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { runTool } from "@/cli/service/tool-process";

// 本物の `gh` や `claude` は動かさない。テストが一時フォルダに置いた偽の実行ファイルを動かす。
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function stub(body: string): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "afktory-tool-"));
  folders.push(folder);
  const path = join(folder, "tool");
  placeFakeCommand(path, body);
  return path;
}

describe("runTool", () => {
  test("returns the standard output", async () => {
    const tool = await stub("echo hello");

    expect(await runTool([tool], { env: {}, timeoutMs: 5000 })).toEqual({
      code: 0,
      stdout: "hello\n",
    });
  });

  test("returns the standard error when it is asked for", async () => {
    const tool = await stub("echo oops >&2; exit 2");

    expect(
      await runTool([tool], { env: {}, timeoutMs: 5000, captureStderr: true }),
    ).toEqual({ code: 2, stdout: "", stderr: "oops\n" });
  });

  test("does not return the standard error unless it is asked for", async () => {
    const tool = await stub("echo oops >&2; exit 2");

    expect(await runTool([tool], { env: {}, timeoutMs: 5000 })).toEqual({
      code: 2,
      stdout: "",
    });
  });

  test("returns the exit code of a tool that fails", async () => {
    const tool = await stub("exit 3");

    expect(await runTool([tool], { env: {}, timeoutMs: 5000 })).toEqual({
      code: 3,
      stdout: "",
    });
  });

  test("passes the arguments", async () => {
    const tool = await stub('printf "%s," "$@"');

    const result = await runTool([tool, "auth", "status"], {
      env: {},
      timeoutMs: 5000,
    });

    expect(result?.stdout).toBe("auth,status,");
  });

  test("passes only the environment it was given", async () => {
    const tool = await stub('printf "%s|%s" "$ONLY" "${HOME-unset}"');

    const result = await runTool([tool], {
      env: { ONLY: "yes" },
      timeoutMs: 5000,
    });

    expect(result?.stdout).toBe("yes|unset");
  });

  test("runs in a folder of its own, not in the folder it was called from", async () => {
    const tool = await stub("pwd -P");

    const result = await runTool([tool], { env: {}, timeoutMs: 5000 });

    expect(result?.stdout.trim()).not.toBe(process.cwd());
  });

  test("runs in the folder that it was given", async () => {
    const tool = await stub("pwd -P");
    const folder = await mkdtemp(join(tmpdir(), "afktory-cwd-"));
    folders.push(folder);

    const result = await runTool([tool], {
      env: {},
      timeoutMs: 5000,
      cwd: folder,
    });

    expect(result?.stdout.trim()).toBe(await realpath(folder));
  });

  test("closes the standard input", async () => {
    const tool = await stub("cat; echo done");

    const result = await runTool([tool], { env: {}, timeoutMs: 5000 });

    expect(result?.stdout).toBe("done\n");
  });

  test("gives nothing when the tool does not exist", async () => {
    expect(
      await runTool(["/nonexistent/tool"], { env: {}, timeoutMs: 5000 }),
    ).toBeUndefined();
  });

  test("gives nothing when the tool does not end in time", async () => {
    const tool = await stub("exec sleep 30");

    expect(
      await runTool([tool], { env: { PATH: "/usr/bin:/bin" }, timeoutMs: 200 }),
    ).toBeUndefined();
  });
});

describe("runTool with killGroup", () => {
  test("returns the standard output of a tool that ends in time", async () => {
    const tool = await stub("echo hello");

    expect(
      await runTool([tool], { env: {}, timeoutMs: 5000, killGroup: true }),
    ).toEqual({ code: 0, stdout: "hello\n" });
  });

  test("gives nothing when the tool does not end in time", async () => {
    const tool = await stub("exec sleep 30");

    expect(
      await runTool([tool], {
        env: { PATH: "/usr/bin:/bin" },
        timeoutMs: 200,
        killGroup: true,
      }),
    ).toBeUndefined();
  });

  test("stops a grandchild too when the tool does not end in time", async () => {
    const folder = await mkdtemp(join(tmpdir(), "afktory-group-"));
    folders.push(folder);
    const pidFile = join(folder, "grandchild.pid");
    // 孫が、標準出力を持ったまま、長く生きる。
    const tool = await stub(`sleep 30 &\necho $! > ${pidFile}\nwait`);

    // 道具が、孫の pid を書き終えてから、時間切れになるように、長めに待つ。
    // pid は、止められる前に書かれているので、読む待ちは短くてよい。
    const result = await runTool([tool], {
      env: { PATH: "/usr/bin:/bin" },
      timeoutMs: 3000,
      killGroup: true,
    });
    const pid = await waitFor(async () => {
      const written = Number((await Bun.file(pidFile).text()).trim());
      return Number.isInteger(written) && written > 0 ? written : undefined;
    }, 1000);
    // 止められた孫は、親に回収されるまで、少しの間、残ることがある。
    const gone = await waitFor(
      async () => (isAlive(pid) ? undefined : true),
      2000,
    );

    expect([result, gone]).toEqual([undefined, true]);
  }, 15_000);
});

// 値が得られるまで、期限(ミリ秒)まで、短い間隔で試す。
async function waitFor<T>(
  attempt: () => Promise<T | undefined>,
  deadlineMs: number,
): Promise<T> {
  const end = Date.now() + deadlineMs;
  for (;;) {
    const value = await attempt().catch(() => undefined);
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error("timed out waiting");
    await Bun.sleep(20);
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
