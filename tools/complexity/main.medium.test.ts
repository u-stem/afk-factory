import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MAX_COMPLEXITY } from "./limits";

const MAIN = join(import.meta.dir, "main.ts");
const REPOSITORY_ROOT = join(import.meta.dir, "..", "..");

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "complexity-main-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function runMain(cwd: string) {
  const { exitCode, stderr } = Bun.spawnSync([process.execPath, MAIN], { cwd });
  return { exitCode, stderr: stderr.toString() };
}

describe("the check of the complexity", () => {
  test("passes on this repository", () => {
    expect(runMain(REPOSITORY_ROOT)).toEqual({ exitCode: 0, stderr: "" });
  });

  test("fails and names a function over the limit", () => {
    const branches = Array.from(
      { length: MAX_COMPLEXITY },
      (_, index) => `  if (a === ${index}) return ${index};`,
    );
    writeFileSync(
      join(folder, "a.ts"),
      [
        "export function pick(a: number) {",
        ...branches,
        "  return -1;",
        "}",
      ].join("\n"),
    );

    expect(runMain(folder)).toEqual({
      exitCode: 1,
      stderr: expect.stringContaining(
        `line 1: function \`pick\` is ${MAX_COMPLEXITY + 1}`,
      ),
    });
  });
});
