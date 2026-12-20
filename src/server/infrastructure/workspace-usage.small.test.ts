import { describe, expect, test } from "bun:test";

import { parseDiskUsage } from "@/server/infrastructure/workspace-usage";

describe("parseDiskUsage", () => {
  test("sums the kilobytes of every line as bytes", () => {
    expect(parseDiskUsage("10\t/data/repos\n20\t/data/runs\n")).toBe(30 * 1024);
  });

  test("ignores a line that is not a size", () => {
    expect(parseDiskUsage("10\t/data/repos\ndu: oops\n")).toBe(10 * 1024);
  });

  test("keeps a path that has spaces", () => {
    expect(parseDiskUsage("5\t/data/my runs\n")).toBe(5 * 1024);
  });

  test("returns zero for a size of zero", () => {
    expect(parseDiskUsage("0\t/data/scratch\n")).toBe(0);
  });

  test("returns null when no line has a size", () => {
    expect(parseDiskUsage("")).toBeNull();
  });
});
