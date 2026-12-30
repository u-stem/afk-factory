import { describe, expect, test } from "bun:test";

import {
  DATA_LOCKED_EXIT_CODE,
  holderPathOf,
  holderText,
  lockPathOf,
  parseHolder,
} from "@/cli/service/data-lock";

const HOLDER = {
  pid: 4242,
  startedAt: "2026-12-18T01:02:03.000Z",
  port: 23500,
  checkout: "/Users/example/repo",
  tag: "v1.2.3",
  commit: "0123456789abcdef0123456789abcdef01234567",
};

describe("lockPathOf", () => {
  test("puts the lock file next to the database", () => {
    expect(lockPathOf("/Users/example/data/afk-factory.db")).toBe(
      "/Users/example/data/afk-factory.db.lock",
    );
  });
});

describe("holderPathOf", () => {
  test("puts the holder file next to the lock file", () => {
    expect(holderPathOf("/Users/example/data/afk-factory.db")).toBe(
      "/Users/example/data/afk-factory.db.lock.json",
    );
  });
});

describe("DATA_LOCKED_EXIT_CODE", () => {
  test("is the exit code of the server that found the database in use", () => {
    expect(DATA_LOCKED_EXIT_CODE).toBe(75);
  });
});

describe("parseHolder", () => {
  test("reads a complete record", () => {
    expect(parseHolder(JSON.stringify(HOLDER))).toEqual(HOLDER);
  });

  test.each([
    ["text that is not JSON", "{not json"],
    ["a record without a pid", JSON.stringify({ ...HOLDER, pid: undefined })],
    ["a zero pid", JSON.stringify({ ...HOLDER, pid: 0 })],
    [
      "a start time that is not a time",
      JSON.stringify({ ...HOLDER, startedAt: "x" }),
    ],
    ["a port out of range", JSON.stringify({ ...HOLDER, port: 70000 })],
  ])("treats %s as an unknown holder", (_case, text) => {
    expect(parseHolder(text)).toBeUndefined();
  });
});

describe("holderText", () => {
  test("names the pid, the port, the checkout and the start", () => {
    expect(holderText(HOLDER)).toBe(
      "pid 4242、ポート 23500、チェックアウト /Users/example/repo、開始 2026-12-18T01:02:03.000Z",
    );
  });

  test("leaves out the port when the holder did not record one", () => {
    expect(holderText({ ...HOLDER, port: null })).not.toContain("ポート");
  });

  test("says the holder is unknown when nothing was recorded", () => {
    expect(holderText(undefined)).toBe("使っているプロセスは分かりません");
  });

  test("strips control characters from what the holder wrote", () => {
    expect(
      holderText({ ...HOLDER, checkout: "/Users/example/\u001b[31mrepo" }),
    ).not.toContain("\u001b");
  });
});
