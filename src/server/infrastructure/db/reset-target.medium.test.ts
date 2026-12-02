import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resetRefusalOnDisk } from "@/server/infrastructure/db/reset-target";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "afk-factory-reset-target-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("resetRefusalOnDisk", () => {
  test("allows a file in data/ whose folders do not exist yet", () => {
    const root = join(dir, "repo");
    mkdirSync(root);

    expect(
      resetRefusalOnDisk({}, root, join(root, "data", "nested", "dev.db")),
    ).toBeUndefined();
  });

  test("allows a file in an existing data/ folder", () => {
    const root = join(dir, "repo");
    mkdirSync(join(root, "data"), { recursive: true });

    expect(
      resetRefusalOnDisk({}, root, join(root, "data", "dev.db")),
    ).toBeUndefined();
  });

  test("refuses when data/ is a link to a folder outside the repository", () => {
    const root = join(dir, "repo");
    const elsewhere = join(dir, "elsewhere");
    mkdirSync(root);
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(root, "data"));

    expect(
      resetRefusalOnDisk({}, root, join(root, "data", "dev.db")),
    ).toContain("only files inside");
  });

  test("allows an existing file in data/", () => {
    const root = join(dir, "repo");
    mkdirSync(join(root, "data"), { recursive: true });
    writeFileSync(join(root, "data", "dev.db"), "");

    expect(
      resetRefusalOnDisk({}, root, join(root, "data", "dev.db")),
    ).toBeUndefined();
  });

  test("refuses when the file is a link to a file outside data/", () => {
    const root = join(dir, "repo");
    const everyday = join(dir, "everyday.db");
    mkdirSync(join(root, "data"), { recursive: true });
    writeFileSync(everyday, "");
    symlinkSync(everyday, join(root, "data", "dev.db"));

    expect(
      resetRefusalOnDisk({}, root, join(root, "data", "dev.db")),
    ).toContain("only files inside");
  });

  test.each([
    ["the file", "dev.db", "dev.db"],
    ["a folder", "nested", join("nested", "dev.db")],
  ])("refuses a broken link (%s)", (_case, link, file) => {
    const root = join(dir, "repo");
    mkdirSync(join(root, "data"), { recursive: true });
    symlinkSync(join(dir, "missing"), join(root, "data", link));

    expect(resetRefusalOnDisk({}, root, join(root, "data", file))).toContain(
      "broken symbolic link",
    );
  });

  test("refuses a path that uses a file as a folder", () => {
    const root = join(dir, "repo");
    mkdirSync(join(root, "data"), { recursive: true });
    writeFileSync(join(root, "data", "f.db"), "");

    const path = join(root, "data", "f.db", "x.db");

    expect(resetRefusalOnDisk({}, root, path)).toBe(
      `Refusing to reset ${path}: the path cannot be resolved (ENOTDIR)`,
    );
  });

  test("refuses a path that goes through a loop of links", () => {
    const root = join(dir, "repo");
    mkdirSync(join(root, "data"), { recursive: true });
    symlinkSync(join(root, "data", "b"), join(root, "data", "a"));
    symlinkSync(join(root, "data", "a"), join(root, "data", "b"));

    const path = join(root, "data", "a", "x.db");

    expect(resetRefusalOnDisk({}, root, path)).toBe(
      `Refusing to reset ${path}: the path cannot be resolved (ELOOP)`,
    );
  });

  test("refuses when the repository root does not exist", () => {
    const root = join(dir, "missing-repo");
    const path = join(root, "data", "dev.db");

    expect(resetRefusalOnDisk({}, root, path)).toBe(
      `Refusing to reset ${path}: the path cannot be resolved (ENOENT)`,
    );
  });

  test("refuses what the path alone already refuses", () => {
    expect(resetRefusalOnDisk({}, dir, ":memory:")).toContain("in memory");
  });
});
