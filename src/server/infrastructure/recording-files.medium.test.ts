import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { RECORDING_LIMITS } from "@/server/domain/recording";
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

// `path` のファイルを開いたままの記述子の数。同じファイルかは、inode で見分ける。
function openDescriptors(): number {
  const target = lstatSync(path);
  return readdirSync("/dev/fd").filter((fd) => {
    try {
      const { dev, ino } = fstatSync(Number(fd));
      return dev === target.dev && ino === target.ino;
    } catch {
      // 一覧を読むために開いた記述子は、もう閉じている。
      return false;
    }
  }).length;
}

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

describe("open", () => {
  test("returns a recording longer than one read, byte for byte", async () => {
    const bytes = new Uint8Array(600 * 1024).map((_, index) => index % 251);
    writeFileSync(path, bytes);

    const video = await files.open(path);

    expect(
      Bun.deepEquals(
        new Uint8Array(await new Response(video).arrayBuffer()),
        bytes,
      ),
    ).toBe(true);
  });

  test.each([
    ["nothing is there", () => {}],
    ["an empty file is there", () => writeFileSync(path, "")],
    ["a folder is there", () => mkdirSync(path)],
    [
      "a named pipe that nobody writes to is there",
      () => {
        Bun.spawnSync(["mkfifo", path]);
      },
    ],
    [
      "a symbolic link is there",
      () => {
        writeFileSync(join(folder, "other"), "video");
        symlinkSync(join(folder, "other"), path);
      },
    ],
    [
      "a file over the limit of the size is there",
      () => {
        writeFileSync(path, "");
        truncateSync(path, RECORDING_LIMITS.maxBytes + 1);
      },
    ],
  ])("returns undefined when %s", async (_case, arrange) => {
    arrange();

    expect(await files.open(path)).toBeUndefined();
  });

  test("fails instead of ending early when the file became shorter", async () => {
    writeFileSync(path, "video");
    const video = await files.open(path);
    truncateSync(path, 0);

    await expect(new Response(video).text()).rejects.toThrow("became shorter");
  });

  test.each([
    ["one read", 5],
    ["several reads", 600 * 1024],
  ])(
    "returns only the checked size when a file of %s became longer",
    async (_case, size) => {
      writeFileSync(path, "v".repeat(size));
      const video = await files.open(path);
      appendFileSync(path, "more".repeat(256 * 1024));

      const text = await new Response(video).text();

      expect(text === "v".repeat(size)).toBe(true);
    },
  );

  test.each([
    ["a folder", () => mkdirSync(path)],
    ["an empty file", () => writeFileSync(path, "")],
  ])("leaves no file open when it refuses %s", async (_case, arrange) => {
    arrange();

    await files.open(path);

    expect(openDescriptors()).toBe(0);
  });

  test("closes the file after the last byte", async () => {
    writeFileSync(path, "video");
    const video = await files.open(path);
    expect(openDescriptors()).toBe(1);

    await new Response(video).text();

    expect(openDescriptors()).toBe(0);
  });

  test("closes the file when reading fails", async () => {
    writeFileSync(path, "video");
    const video = await files.open(path);
    truncateSync(path, 0);
    expect(openDescriptors()).toBe(1);

    await expect(new Response(video).text()).rejects.toThrow("became shorter");

    expect(openDescriptors()).toBe(0);
  });

  test("stops reading and closes the file when the reader cancels", async () => {
    writeFileSync(path, "video");
    const video = await files.open(path);
    expect(openDescriptors()).toBe(1);

    await video?.cancel();

    expect(openDescriptors()).toBe(0);

    expect(await video?.getReader().read()).toEqual({
      done: true,
      value: undefined,
    });
  });
});
