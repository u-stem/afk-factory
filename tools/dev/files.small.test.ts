import { describe, expect, test } from "bun:test";

import { haveFilesChanged } from "./files";

describe("haveFilesChanged", () => {
  test.each([
    ["same files", new Set(["a.ts", "b.ts"]), new Set(["b.ts", "a.ts"])],
    ["two empty sets", new Set<string>(), new Set<string>()],
  ])("is false when the files match (%s)", (_case, before, after) => {
    expect(haveFilesChanged(before, after)).toBe(false);
  });

  test.each([
    ["added", new Set(["a.ts"]), new Set(["a.ts", "b.ts"])],
    ["removed", new Set(["a.ts", "b.ts"]), new Set(["a.ts"])],
    ["renamed", new Set(["a.ts"]), new Set(["b.ts"])],
  ])("is true when the files differ (%s)", (_case, before, after) => {
    expect(haveFilesChanged(before, after)).toBe(true);
  });
});
