import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fileCoverage } from "./coverage-data.test-support";
import { writeFragment } from "./fragment";
import { readFragments } from "./merge";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "afk-fragment-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("readFragments", () => {
  test("reads what writeFragment wrote", () => {
    const fragment = {
      instrumentedFiles: 2,
      data: { "/a.ts": fileCoverage("/a.ts", [1]) },
    };
    writeFragment(dir, "one", fragment);

    expect(readFragments(dir)).toEqual([{ name: "one", fragment }]);
  });

  test("reads one fragment per id", () => {
    writeFragment(dir, "one", { instrumentedFiles: 1, data: null });
    writeFragment(dir, "two", { instrumentedFiles: 1, data: null });

    expect(readFragments(dir)).toHaveLength(2);
  });

  test("keeps the last fragment written with the same id", () => {
    writeFragment(dir, "one", { instrumentedFiles: 1, data: null });
    writeFragment(dir, "one", { instrumentedFiles: 5, data: null });

    expect(readFragments(dir)).toEqual([
      { name: "one", fragment: { instrumentedFiles: 5, data: null } },
    ]);
  });

  test("skips a file that is still being written", () => {
    writeFileSync(join(dir, "one.json.tmp"), "{ half");

    expect(readFragments(dir)).toEqual([]);
  });

  test("rejects a file that is not a fragment", () => {
    writeFileSync(join(dir, "one.json"), '{"instrumentedFiles":"many"}');

    expect(() => readFragments(dir)).toThrow();
  });
});
