import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { measureComplexity } from "./measure";

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "complexity-test-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const BRANCHING = `export function pick(a: number) {
  if (a === 1) return "one";
  if (a === 2) return "two";
  return "many";
}
`;

describe("measureComplexity", () => {
  test("finds the functions over the limit outside the tests", async () => {
    for (const name of ["a.ts", "a.small.test.ts", "b.test-support.ts"]) {
      writeFileSync(join(folder, name), BRANCHING);
    }

    expect(await measureComplexity(folder, 2)).toEqual([
      { path: "a.ts", line: 1, name: "function `pick`", complexity: 3 },
    ]);
  });

  test("finds nothing at the limit", async () => {
    writeFileSync(join(folder, "a.ts"), BRANCHING);

    expect(await measureComplexity(folder, 3)).toEqual([]);
  });

  test("fails when a file cannot be read as code", async () => {
    writeFileSync(join(folder, "a.ts"), "export function {");

    await expect(measureComplexity(folder, 2)).rejects.toThrow("oxlint failed");
  });
});
