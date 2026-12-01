import { describe, expect, test } from "bun:test";
import { haveFilesChanged } from "./files";

describe("haveFilesChanged", () => {
  test("is false for the same files", () => {
    expect(
      haveFilesChanged(new Set(["a.ts", "b.ts"]), new Set(["b.ts", "a.ts"])),
    ).toBe(false);
  });

  test("is true when a file is added", () => {
    expect(haveFilesChanged(new Set(["a.ts"]), new Set(["a.ts", "b.ts"]))).toBe(
      true,
    );
  });

  test("is true when a file is removed", () => {
    expect(haveFilesChanged(new Set(["a.ts", "b.ts"]), new Set(["a.ts"]))).toBe(
      true,
    );
  });

  test("is true when a file is renamed", () => {
    expect(haveFilesChanged(new Set(["a.ts"]), new Set(["b.ts"]))).toBe(true);
  });

  test("is false for two empty sets", () => {
    expect(haveFilesChanged(new Set(), new Set())).toBe(false);
  });
});
