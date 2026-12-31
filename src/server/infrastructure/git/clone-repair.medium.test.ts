import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

import {
  keepGenuineLoose,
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

test("fails without objects to put back when neither place has them", () => {
  const repo = join(root, "repo");
  const fresh = join(root, "fresh");
  mkdirSync(repo);
  mkdirSync(fresh);

  expect(() => swapObjects(repo, fresh)).toThrow();

  expect(existsSync(join(repo, "objects"))).toBe(false);
});

describe("keepGenuineLoose", () => {
  const OPENED = "blob 5\0hello";

  // 外した置き場に loose のファイルを書き、複製の中の同じ場所のパスを返す。
  function place(oid: string, data: Uint8Array | string): string {
    const folder = join(root, "replaced", oid.slice(0, 2));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, oid.slice(2)), data);
    return join(root, "repo", "objects", oid.slice(0, 2), oid.slice(2));
  }

  const keep = () =>
    keepGenuineLoose(join(root, "replaced"), join(root, "repo"));

  test.each(["sha1", "sha256"] as const)(
    "keeps an object whose %s id matches",
    async (algorithm) => {
      const oid = new Bun.CryptoHasher(algorithm).update(OPENED).digest("hex");
      const kept = place(oid, deflateSync(Buffer.from(OPENED)));

      await keep();

      expect(existsSync(kept)).toBe(true);
    },
  );

  test("leaves out a file that cannot be opened", async () => {
    const left = place("a".repeat(40), "garbage");

    await keep();

    expect(existsSync(left)).toBe(false);
  });

  test("does not touch an object that the clone already has", async () => {
    const oid = new Bun.CryptoHasher("sha1").update(OPENED).digest("hex");
    const path = place(oid, deflateSync(Buffer.from(OPENED)));
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, "fresh");

    await keep();

    expect(readFileSync(path, "utf8")).toBe("fresh");
  });
});
