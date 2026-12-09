import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRunDir, STALE_AFTER_MS } from "./run-dir";

const NOW = Date.now();

let parent: string;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "afk-run-dir-"));
});

afterEach(() => {
  rmSync(parent, { recursive: true, force: true });
});

function makeAged(name: string, ageMs: number) {
  const path = join(parent, name);
  mkdirSync(path);
  const time = new Date(NOW - ageMs);
  utimesSync(path, time, time);
  return path;
}

describe("createRunDir", () => {
  test("creates a new folder under the parent", () => {
    const dir = createRunDir(parent, NOW);

    expect(dir.startsWith(join(parent, "run-"))).toBe(true);
  });

  test("creates the parent when it is missing", () => {
    const dir = createRunDir(join(parent, "missing"), NOW);

    expect(existsSync(dir)).toBe(true);
  });

  test("creates a different folder for each run", () => {
    expect(createRunDir(parent, NOW)).not.toBe(createRunDir(parent, NOW));
  });

  test("removes a run folder older than a day", () => {
    const old = makeAged("run-old", STALE_AFTER_MS + 1000);

    createRunDir(parent, NOW);

    expect(existsSync(old)).toBe(false);
  });

  test("keeps a run folder newer than a day", () => {
    const recent = makeAged("run-recent", STALE_AFTER_MS - 60_000);

    createRunDir(parent, NOW);

    expect(existsSync(recent)).toBe(true);
  });

  test("keeps an old file that is not a run folder", () => {
    const other = makeAged("other", STALE_AFTER_MS + 1000);

    createRunDir(parent, NOW);

    expect(existsSync(other)).toBe(true);
  });

  test("ignores a plain file named like a run folder when it is new", () => {
    writeFileSync(join(parent, "run-file"), "");

    expect(() => createRunDir(parent, NOW)).not.toThrow();
  });
});
