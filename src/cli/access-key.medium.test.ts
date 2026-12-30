import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { accessKeyReader } from "@/cli/access-key";

const KEY = "a".repeat(43);

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "afktory-access-key-"));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function place(port: number, content: string): void {
  const folder = join(home, ".local", "share", "afk-factory", "access-keys");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, String(port)), content);
}

describe("accessKeyReader", () => {
  test.each([
    ["with a final newline", `${KEY}\n`],
    ["without one", KEY],
  ])("reads the key of the port (%s)", async (_case, content) => {
    place(23999, content);

    expect(await accessKeyReader({}, home)(23999)).toBe(KEY);
  });

  test("reads under XDG_DATA_HOME when it is set", async () => {
    const xdg = join(home, "xdg");
    mkdirSync(join(xdg, "afk-factory", "access-keys"), { recursive: true });
    writeFileSync(join(xdg, "afk-factory", "access-keys", "23999"), KEY);

    expect(await accessKeyReader({ XDG_DATA_HOME: xdg }, home)(23999)).toBe(
      KEY,
    );
  });

  test("finds no key without a file", async () => {
    expect(await accessKeyReader({}, home)(23999)).toBeUndefined();
  });

  test.each([
    ["empty", ""],
    ["too short", "abc"],
    ["a header injection", `${KEY}\r\nX-Other: 1\n`],
    ["far too long", "a".repeat(10_000)],
  ])("finds no key in a malformed file (%s)", async (_case, content) => {
    place(23999, content);

    expect(await accessKeyReader({}, home)(23999)).toBeUndefined();
  });

  test("finds no key when the place is a folder", async () => {
    place(1, KEY);
    mkdirSync(
      join(home, ".local", "share", "afk-factory", "access-keys", "23999"),
    );

    expect(await accessKeyReader({}, home)(23999)).toBeUndefined();
  });

  test("reads the file anew for each request", async () => {
    const read = accessKeyReader({}, home);
    await read(23999);
    place(23999, KEY);

    expect(await read(23999)).toBe(KEY);
  });
});
