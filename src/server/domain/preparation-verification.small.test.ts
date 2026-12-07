import { describe, expect, test } from "bun:test";

import {
  MAX_NOTICE_PATHS,
  noticePaths,
  WATCHED_FILE_NAMES,
  watchedChanges,
} from "@/server/domain/preparation-verification";

describe("watchedChanges", () => {
  test.each([
    "package.json",
    "packages/a/package.json",
    "apps/web/deep/bun.lock",
    ".tool-versions",
  ])("picks a watched file name (%s)", (path) => {
    expect(watchedChanges([path], [])).toEqual([path]);
  });

  test("picks a file under .afk-factory", () => {
    expect(watchedChanges([".afk-factory/x"], [])).toEqual([".afk-factory/x"]);
  });

  test("picks a path the draft named as a source", () => {
    expect(watchedChanges(["scripts/ci.sh"], ["scripts/ci.sh"])).toEqual([
      "scripts/ci.sh",
    ]);
  });

  test("ignores unrelated paths", () => {
    expect(watchedChanges(["src/index.ts", "my-package.json"], [])).toEqual([]);
  });

  test("keeps the order of the given paths", () => {
    expect(watchedChanges(["b/package.json", "a/bun.lock"], [])).toEqual([
      "b/package.json",
      "a/bun.lock",
    ]);
  });
});

describe("WATCHED_FILE_NAMES", () => {
  test("has no duplicates", () => {
    expect(new Set(WATCHED_FILE_NAMES).size).toBe(WATCHED_FILE_NAMES.length);
  });
});

describe("noticePaths", () => {
  test("keeps paths within the cap untruncated", () => {
    expect(noticePaths(["a", "b"])).toEqual({
      paths: ["a", "b"],
      truncated: false,
    });
  });

  test("cuts paths over the cap and marks truncation", () => {
    const many = Array.from(
      { length: MAX_NOTICE_PATHS + 1 },
      (_, index) => `f${index}`,
    );
    expect(noticePaths(many)).toEqual({
      paths: many.slice(0, MAX_NOTICE_PATHS),
      truncated: true,
    });
  });
});
