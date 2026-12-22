import { describe, expect, test } from "bun:test";

import {
  exportedEntries,
  opensPattern,
  removedEntries,
} from "@/server/domain/package-record";

describe("exportedEntries", () => {
  test.each([
    ["no field", undefined, null],
    ["null", null, null],
    ["a string", "./index.js", [{ key: ".", blocked: false }]],
    ["an array", ["./index.js"], [{ key: ".", blocked: false }]],
    [
      "a table of conditions",
      { import: "./index.mjs", require: "./index.cjs" },
      [{ key: ".", blocked: false }],
    ],
    [
      "a table of entries",
      { ".": "./index.js", "./vercel": { import: "./v.js" }, "./x": null },
      [
        { key: ".", blocked: false },
        { key: "./vercel", blocked: false },
        { key: "./x", blocked: true },
      ],
    ],
  ])("reads %s", (_case, value, expected) => {
    expect(exportedEntries(value)).toEqual(expected);
  });
});

describe("removedEntries", () => {
  // 前と後のキーから、なくなった入口を求める。`!` で始まるキーは、閉じた入口である。
  function removed(before: readonly string[], after: readonly string[]) {
    const entries = (keys: readonly string[]) =>
      keys.map((key) => ({
        key: key.replace(/^!/, ""),
        blocked: key.startsWith("!"),
      }));
    return removedEntries(entries(before), entries(after));
  }

  test.each<[string, string[], string[], string[]]>([
    ["an entry that is gone", [".", "./vercel"], ["."], ["./vercel"]],
    ["an entry that is now blocked", ["./a"], ["!./a", "./*"], ["./a"]],
    ["nothing for an entry that was already blocked", ["!./a"], [], []],
    ["nothing for an entry a pattern covers", ["./a/b"], ["./a/*"], []],
    ["nothing for an entry a folder covers", ["./a/b"], ["./a/"], []],
    ["an entry outside the suffix", ["./a.css"], ["./*.js"], ["./a.css"]],
    [
      "an entry the closest pattern blocks",
      ["./internal/a"],
      ["./*", "!./internal/*"],
      ["./internal/a"],
    ],
    [
      "an entry the longer of two patterns blocks",
      ["./a.css"],
      ["./*", "!./*.css"],
      ["./a.css"],
    ],
    ["a pattern that is gone", ["./a/*"], ["./a/b"], ["./a/*"]],
    [
      "a pattern that is newly blocked",
      ["./*"],
      ["./*", "!./internal/*"],
      ["./internal/*"],
    ],
    [
      "a folder that is newly blocked",
      ["./"],
      ["./", "!./internal/"],
      ["./internal/"],
    ],
    ["a file that is newly blocked", ["./*"], ["./*", "!./a"], ["./a"]],
    [
      "a blocked pattern that meets a longer suffix",
      ["./features/*.js"],
      ["./features/*.js", "!./features/internal/*"],
      ["./features/internal/*"],
    ],
    ["a blocked suffix", ["./a/*"], ["./a/*", "!./a/*.css"], ["./a/*.css"]],
    [
      "nothing for a blocked suffix that a closer pattern keeps open",
      ["./a/*"],
      ["./a/*", "!./*.css"],
      [],
    ],
    [
      "nothing for a pattern that was already blocked",
      ["./*", "!./internal/*"],
      ["./*", "!./internal/*"],
      [],
    ],
    [
      "nothing for a blocked pattern that was never open",
      ["./a/*"],
      ["./a/*", "!./b/*"],
      [],
    ],
    [
      "nothing for a blocked pattern when only a file was open",
      ["./a"],
      ["./a", "!./b/*"],
      [],
    ],
    [
      "nothing when a longer pattern keeps the old entries open",
      ["./a/*.js"],
      ["./a/*.js", "!./a/*"],
      [],
    ],
    [
      "only the pattern that is gone when a blocked pattern shares its suffix but not its prefix",
      ["./a/b/*"],
      ["!./a/b.js", "./a/*.css", "!./b/*"],
      ["./a/b/*"],
    ],
    [
      "only the pattern that is gone when a blocked pattern shares its prefix but not its suffix",
      ["./a/*.json"],
      ["!./a/b*.js"],
      ["./a/*.json"],
    ],
  ])("returns %s", (_case, before, after, expected) => {
    expect(removed(before, after)).toEqual(expected);
  });
});

describe("opensPattern", () => {
  test.each([
    ["a pattern", "./*", false, true],
    ["a folder", "./a/", false, true],
    ["a single entry", "./a", false, false],
    ["a blocked pattern", "./a/*", true, false],
  ])("answers for %s", (_case, key, blocked, expected) => {
    expect(opensPattern([{ key, blocked }])).toBe(expected);
  });

  test("answers true when only one of the entries is a pattern", () => {
    expect(
      opensPattern([
        { key: ".", blocked: false },
        { key: "./*", blocked: false },
      ]),
    ).toBe(true);
  });
});
