import { describe, expect, test } from "bun:test";

import {
  resetRefusal,
  resolutionFailure,
} from "@/server/infrastructure/db/reset-target";

const REPOSITORY_ROOT = "/work/afk-factory";

describe("resetRefusal", () => {
  test.each([
    ["default development path", "/work/afk-factory/data/afk-factory.dev.db"],
    ["custom path inside data/", "/work/afk-factory/data/nested/other.db"],
    ["file name that starts with ..", "/work/afk-factory/data/..foo.db"],
  ])("allows a file inside data/ (%s)", (_case, path) => {
    expect(resetRefusal({}, REPOSITORY_ROOT, path)).toBeUndefined();
  });

  test.each<[string, Record<string, string>, string, string]>([
    [
      "production",
      { NODE_ENV: "production" },
      "/work/afk-factory/data/afk-factory.dev.db",
      "NODE_ENV is production",
    ],
    ["in-memory database", {}, ":memory:", "in memory"],
    [
      "everyday database",
      {},
      "/home/me/.local/share/afk-factory/afk-factory.db",
      "only files inside /work/afk-factory/data",
    ],
    [
      "path that escapes data/ via ..",
      {},
      "/work/afk-factory/data/../afk-factory.db",
      "only files inside /work/afk-factory/data",
    ],
    [
      "the data/ folder itself",
      {},
      "/work/afk-factory/data",
      "only files inside /work/afk-factory/data",
    ],
    [
      "sibling folder that starts with data",
      {},
      "/work/afk-factory/data-old/afk-factory.dev.db",
      "only files inside /work/afk-factory/data",
    ],
  ])("refuses to reset (%s)", (_case, env, path, reason) => {
    expect(resetRefusal(env, REPOSITORY_ROOT, path)).toContain(reason);
  });
});

describe("resolutionFailure", () => {
  test("uses the code of a file system error", () => {
    const error = Object.assign(new Error("ENOTDIR: not a directory"), {
      code: "ENOTDIR",
    });

    expect(resolutionFailure(error)).toBe("ENOTDIR");
  });

  test.each<[string, unknown]>([
    ["error without a code", new Error("boom")],
    [
      "error with a code that is not a string",
      Object.assign(new Error("boom"), { code: 1 }),
    ],
    ["value that is not an error", "boom"],
  ])("falls back to a generic reason (%s)", (_case, error) => {
    expect(resolutionFailure(error)).toBe("unknown error");
  });
});
