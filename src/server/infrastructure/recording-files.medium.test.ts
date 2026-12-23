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

import { createRecordingFiles } from "@/server/infrastructure/recording-files";

const files = createRecordingFiles();

let folder: string;
let path: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "recording-files-"));
  path = join(folder, "recording.webm");
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("sizeOf", () => {
  test("returns the size of a regular file", async () => {
    writeFileSync(path, "video");

    expect(await files.sizeOf(path)).toBe(5);
  });

  test.each([
    ["nothing is there", () => {}],
    ["a folder is there", () => mkdirSync(path)],
    [
      "a symbolic link is there",
      () => {
        writeFileSync(join(folder, "other"), "video");
        symlinkSync(join(folder, "other"), path);
      },
    ],
  ])("returns undefined when %s", async (_case, arrange) => {
    arrange();

    expect(await files.sizeOf(path)).toBeUndefined();
  });
});

describe("clear", () => {
  test.each([
    ["a file", () => writeFileSync(path, "video")],
    ["a folder", () => mkdirSync(join(path, "inner"), { recursive: true })],
    ["nothing", () => {}],
  ])("leaves nothing where there was %s", async (_case, arrange) => {
    arrange();

    await files.clear(path);

    expect(existsSync(path)).toBe(false);
  });
});
