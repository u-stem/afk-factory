import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { makeOwnFolder } from "@/server/infrastructure/own-folder";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "own-folder-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("makeOwnFolder", () => {
  test("makes the folder with the ones above it", async () => {
    await makeOwnFolder(join(root, "run/out"));

    expect(existsSync(join(root, "run/out"))).toBe(true);
  });

  test("leaves what is in a folder that is there", async () => {
    mkdirSync(join(root, "out"));
    writeFileSync(join(root, "out/a"), "");

    await makeOwnFolder(join(root, "out"));

    expect(existsSync(join(root, "out/a"))).toBe(true);
  });

  test("refuses a link to another folder", async () => {
    mkdirSync(join(root, "other"));
    symlinkSync(join(root, "other"), join(root, "out"));

    await expect(makeOwnFolder(join(root, "out"))).rejects.toThrow(
      `${join(root, "out")} is a link, not a folder`,
    );
  });
});
