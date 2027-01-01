import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  pidOfTimedOut,
  readPid,
  waitForPid,
} from "@/server/infrastructure/process/pid-file.test-support";

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "pid-file-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function pidFile(content?: string): string {
  const path = join(folder, "pid");
  if (content !== undefined) writeFileSync(path, content);
  return path;
}

describe("readPid", () => {
  test("reads a positive pid with its trailing newline", () => {
    expect(readPid(pidFile("1234\n"))).toBe(1234);
  });

  test.each<[string, string | undefined]>([
    ["missing file", undefined],
    ["empty file", ""],
    ["zero", "0\n"],
    ["negative", "-5\n"],
    ["not a number", "abc\n"],
    ["two numbers", "12 34\n"],
  ])("returns undefined without a positive pid (%s)", (_case, content) => {
    expect(readPid(pidFile(content))).toBeUndefined();
  });
});

describe("waitForPid", () => {
  test.each<[string, string | undefined]>([
    ["missing file", undefined],
    ["empty file", ""],
  ])("waits until the file holds the pid (%s)", async (_case, content) => {
    const path = pidFile(content);
    setTimeout(() => writeFileSync(path, "4321\n"), 50);

    expect(await waitForPid(path)).toBe(4321);
  });

  test("throws on content that is not a positive pid", async () => {
    const path = pidFile("0\n");

    expect(await waitForPid(path).catch((error: unknown) => error)).toEqual(
      new Error(`Invalid pid in ${path}: "0"`),
    );
  });

  test("throws when no pid arrives in time", async () => {
    const path = pidFile("");

    expect(await waitForPid(path, 50).catch((error: unknown) => error)).toEqual(
      new Error(`No pid in ${path} within 50 ms`),
    );
  });
});

describe("pidOfTimedOut", () => {
  test("runs the command again for longer until it has written its pid", async () => {
    const path = pidFile();
    const limits: number[] = [];

    const pid = await pidOfTimedOut(path, 10, async (timeoutMs) => {
      limits.push(timeoutMs);
      if (limits.length === 3) writeFileSync(path, "4321\n");
    });

    expect([pid, limits]).toEqual([4321, [10, 20, 40]]);
  });
});
