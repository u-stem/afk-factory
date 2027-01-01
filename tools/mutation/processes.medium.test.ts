import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { waitForPid } from "@/server/infrastructure/process/pid-file.test-support";

import { readProcesses, watchDescendants } from "./processes";
import { isRunning } from "./repository.test-support";

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "mutation-processes-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 別のセッションで `sleep` を起こし、pid を書く。ランナーがテストを起こすときと同じ形である。
const START_DETACHED = `
  const child = require("node:child_process")
    .spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
  require("node:fs").writeFileSync(process.argv[1], String(child.pid));
`;

function start(script: string) {
  const pidFile = join(folder, "pid");
  const child = Bun.spawn([process.execPath, "-e", script, pidFile], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  return { child, pidFile };
}

// 止めたプロセスは、親に回収されるまで少し残る。
async function disappears(pid: number): Promise<boolean> {
  const giveUpAt = performance.now() + 3000;
  while (isRunning(pid) && performance.now() < giveUpAt) await Bun.sleep(20);
  return !isRunning(pid);
}

describe("watchDescendants when ps stops working", () => {
  // 控えに載ってから、`readsLeft` 回だけ読めて、その後は読めなくなる。
  async function stopWithFailingReads(readsLeft: number, waitMs: number) {
    const { child, pidFile } = start(
      `${START_DETACHED} setInterval(() => {}, 1000);`,
    );
    const pid = await waitForPid(pidFile);
    const first = Promise.withResolvers<void>();
    let left = Number.POSITIVE_INFINITY;
    const watch = watchDescendants(child.pid, async () => {
      if (left <= 0) return undefined;
      left -= 1;
      const table = await readProcesses();
      first.resolve();
      return table;
    });
    await first.promise;
    left = readsLeft;
    await Bun.sleep(waitMs);
    const stopped = await watch.stop();
    return { child, pid, stopped };
  }

  test.each([
    ["before pausing", 0],
    ["after pausing", 1],
  ])("still kills what it has recorded (%s)", async (_case, readsLeft) => {
    const { pid, stopped } = await stopWithFailingReads(readsLeft, 0);
    expect([stopped, await disappears(pid)]).toEqual([false, true]);
  });

  test("does not signal an old record, whose pid may be reused", async () => {
    const { child, pid } = await stopWithFailingReads(0, 2500);
    try {
      expect(isRunning(pid)).toBe(true);
    } finally {
      process.kill(pid, "SIGKILL");
      child.kill("SIGKILL");
    }
  });
});

describe("watchDescendants", () => {
  test("stops a descendant in another session", async () => {
    const { child, pidFile } = start(
      `${START_DETACHED} setInterval(() => {}, 1000);`,
    );
    const watch = watchDescendants(child.pid);
    const pid = await waitForPid(pidFile);
    expect({
      stopped: await watch.stop(),
      descendant: isRunning(pid),
    }).toEqual({ stopped: true, descendant: false });
  });

  test("stops a descendant whose parent has already exited", async () => {
    // 控えは1秒ごとなので、親は、それより長く動いてから終わる。
    const { child, pidFile } = start(
      `${START_DETACHED} child.unref(); setTimeout(() => process.exit(), 2500);`,
    );
    const watch = watchDescendants(child.pid);
    const pid = await waitForPid(pidFile);
    await child.exited;
    const before = isRunning(pid);
    await watch.stop();
    expect([before, isRunning(pid)]).toEqual([true, false]);
  });

  test("does not touch a process that it did not start", async () => {
    const other = Bun.spawn(["sleep", "60"]);
    try {
      const { child } = start("setInterval(() => {}, 1000)");
      await watchDescendants(child.pid).stop();
      expect(isRunning(other.pid)).toBe(true);
    } finally {
      other.kill("SIGKILL");
    }
  });
});
