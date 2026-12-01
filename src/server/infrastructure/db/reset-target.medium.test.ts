import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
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

  test("refuses what the path alone already refuses", () => {
    expect(resetRefusalOnDisk({}, dir, ":memory:")).toContain("in memory");
  });
});
