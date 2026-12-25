import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { replaceFile } from "@/server/infrastructure/replace-file";

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "replace-file-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("replaceFile", () => {
  test("writes a file in the place of the one before it", async () => {
    const path = join(folder, "a.html");
    await replaceFile(path, "a longer text");

    await replaceFile(path, "short");

    expect(readFileSync(path, "utf8")).toBe("short");
  });

  test("does not write through a link in its place", async () => {
    const other = join(folder, "other");
    const path = join(folder, "a.html");
    writeFileSync(other, "kept");
    symlinkSync(other, path);

    await replaceFile(path, "new");

    expect([readFileSync(other, "utf8"), readFileSync(path, "utf8")]).toEqual([
      "kept",
      "new",
    ]);
  });
});
