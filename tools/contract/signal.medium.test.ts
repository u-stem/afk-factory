import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { waitForPid } from "@/server/infrastructure/process/pid-file.test-support";

// 本物の `main.ts` を、答えを返さない偽の `gh` に向けて動かし、実行の途中で SIGTERM を送る。
// 偽の `gh` は PATH の先頭に置くので、GitHub には出ない。

const MAIN = join(import.meta.dir, "main.ts");
const TIMEOUT_MS = 60_000;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("a contract check that is stopped by a signal", () => {
  let folder = "";
  let temporary = "";
  let mode = 0;
  let exitCode = 0;
  let left: string[] = [];
  let running = true;
  let sleeper: number | undefined;
  let child: ReturnType<typeof Bun.spawn> | undefined;

  const captureFolders = () =>
    readdirSync(temporary).filter((name) => name.startsWith("afk-contract-"));

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "afk-contract-signal-"));
    temporary = mkdtempSync(join(folder, "tmp-"));
    const bin = join(folder, "bin");
    const reached = join(folder, "reached");
    mkdirSync(bin);
    placeFakeCommand(join(bin, "gh"), `echo $$ > '${reached}'\nexec sleep 60`);
    child = Bun.spawn([process.execPath, MAIN], {
      env: {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
        TMPDIR: temporary,
      },
      stdout: "ignore",
      stderr: "ignore",
    });
    const pid = await waitForPid(reached, 40_000);
    sleeper = pid;
    const [captures = ""] = captureFolders();
    mode = statSync(join(temporary, captures)).mode & 0o777;
    child.kill("SIGTERM");
    exitCode = await child.exited;
    left = captureFolders();
    // 親を失った子が片づくまで、少しかかることがある。
    const giveUpAt = Date.now() + 5_000;
    while (alive(pid) && Date.now() < giveUpAt) await Bun.sleep(20);
    running = alive(pid);
  }, TIMEOUT_MS);

  afterAll(() => {
    child?.kill("SIGKILL");
    // 直す前の実装では、偽の gh が残る。このテストが起こしたプロセスなので、止める。
    if (sleeper !== undefined && alive(sleeper))
      process.kill(sleeper, "SIGKILL");
    rmSync(folder, { recursive: true, force: true });
  });

  test("keeps the captured answers where only the owner can read them", () => {
    expect(mode).toBe(0o700);
  });

  test("exits with 128 plus the signal number", () => {
    expect(exitCode).toBe(143);
  });

  test("removes the captured answers", () => {
    expect(left).toEqual([]);
  });

  test("stops the gh that it started", () => {
    expect(running).toBe(false);
  });
});
