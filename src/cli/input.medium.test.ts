import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readFileLimited } from "@/cli/input";

let root = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "afktory-input-"));
  await writeFile(join(root, "spec.md"), "説明\n");
  await writeFile(join(root, "bom.md"), "\ufeff説明");
  await writeFile(join(root, "big.md"), "x".repeat(11));
  await mkdir(join(root, "folder"));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("readFileLimited", () => {
  test("reads a regular file", async () => {
    expect(await readFileLimited(join(root, "spec.md"), 100)).toEqual({
      kind: "ok",
      text: "説明\n",
    });
  });

  test("drops a byte order mark at the start of a file", async () => {
    expect(await readFileLimited(join(root, "bom.md"), 100)).toEqual({
      kind: "ok",
      text: "説明",
    });
  });

  test("keeps a byte order mark at the start of a file when asked to", async () => {
    expect(
      await readFileLimited(join(root, "bom.md"), 100, { keepBom: true }),
    ).toEqual({ kind: "ok", text: "\ufeff説明" });
  });

  test("reads a file of exactly the limit", async () => {
    expect(await readFileLimited(join(root, "big.md"), 11)).toMatchObject({
      kind: "ok",
    });
  });

  test("stops at a file over the limit", async () => {
    expect(await readFileLimited(join(root, "big.md"), 10)).toEqual({
      kind: "too_large",
    });
  });

  test("refuses a folder", async () => {
    expect(await readFileLimited(join(root, "folder"), 100)).toEqual({
      kind: "not_file",
    });
  });

  test("reports a file that is not there", async () => {
    expect(await readFileLimited(join(root, "none.md"), 100)).toEqual({
      kind: "unreadable",
    });
  });
});
