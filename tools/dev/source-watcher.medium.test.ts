import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  scanFiles,
  type SourceWatcher,
  watchSourceFiles,
} from "./source-watcher";

let directory: string;
let watcher: SourceWatcher | undefined;
// 見張りが受け取る変更の知らせ。`fs.watch` は、できたばかりのフォルダでは、知らせが届かないことがあるので、知らせは自分で起こす。
let notify: () => void = () => {};

const subscribe = (_directory: string, listener: () => void) => {
  notify = listener;
  return { close: () => {} };
};

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "afk-source-watcher-"));
  await mkdir(join(directory, "nested"));
  await Bun.write(join(directory, "nested", "first.ts"), "export {};\n");
});

afterEach(async () => {
  watcher?.close();
  watcher = undefined;
  await rm(directory, { recursive: true, force: true });
});

describe("scanFiles", () => {
  test("lists the files by their relative paths", async () => {
    expect([...(await scanFiles(directory))]).toEqual(["nested/first.ts"]);
  });
});

describe("watchSourceFiles", () => {
  test("calls onChange when a file is added", async () => {
    const { promise, resolve } = Promise.withResolvers<string>();
    watcher = await watchSourceFiles({
      directory,
      subscribe,
      onChange: async () => resolve("called"),
      onError: () => {},
    });

    await Bun.write(join(directory, "second.ts"), "export {};\n");
    notify();

    expect(await promise).toBe("called");
  });

  test("passes the failure of onChange to onError", async () => {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    watcher = await watchSourceFiles({
      directory,
      subscribe,
      onChange: async () => {
        throw new Error("rebuild failed");
      },
      onError: resolve,
    });

    await Bun.write(join(directory, "second.ts"), "export {};\n");
    notify();

    expect(await promise).toEqual(new Error("rebuild failed"));
  });

  test("does not call onChange when only the content changes", async () => {
    let calls = 0;
    watcher = await watchSourceFiles({
      directory,
      subscribe,
      onChange: async () => {
        calls += 1;
      },
      onError: () => {},
    });

    await Bun.write(
      join(directory, "nested", "first.ts"),
      "export const a = 1;\n",
    );
    notify();
    await Bun.sleep(300);

    expect(calls).toBe(0);
  });
});
