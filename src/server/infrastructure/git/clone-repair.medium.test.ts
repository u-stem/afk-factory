import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  replacedPacks,
  swapObjects,
} from "@/server/infrastructure/git/clone-repair";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "clone-repair-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

test("puts the objects back when the new ones cannot be moved in", () => {
  const repo = join(root, "repo");
  const fresh = join(root, "fresh");
  mkdirSync(join(repo, "objects", "ab"), { recursive: true });
  mkdirSync(fresh);

  expect(() => swapObjects(repo, fresh)).toThrow();

  expect(existsSync(join(repo, "objects", "ab"))).toBe(true);
});

test("lists only the pack files, not their indexes or folders", () => {
  const pack = join(root, "pack");
  mkdirSync(join(pack, "folder.pack"), { recursive: true });
  writeFileSync(join(pack, "a.pack"), "");
  writeFileSync(join(pack, "a.idx"), "");

  expect(replacedPacks(root)).toEqual([join(pack, "a.pack")]);
});
