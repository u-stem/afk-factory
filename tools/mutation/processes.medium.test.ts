import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { waitForPid } from "@/server/infrastructure/process/pid-file";

import { watchDescendants } from "./processes";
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
