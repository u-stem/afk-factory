import { describe, expect, test } from "bun:test";

import {
  exportedEntries,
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
  ])("returns %s", (_case, before, after, expected) => {
    expect(removed(before, after)).toEqual(expected);
  });
});
