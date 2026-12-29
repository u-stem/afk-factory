import { describe, expect, test } from "bun:test";

import type { ChangeSummary } from "@/server/domain/change-summary";
import {
  parseStoredChangeSummary,
  stringifyChangeSummary,
} from "@/server/infrastructure/change-summary";

const SUMMARY: ChangeSummary = {
  fileCount: 3,
  addedLines: 20,
  deletedLines: 4,
  binaryFileCount: 1,
  productionLines: 9,
  flags: [{ kind: "dependencies", count: 2 }],
};

describe("parseStoredChangeSummary", () => {
  test("reports that nothing is stored for a NULL column", () => {
    expect(parseStoredChangeSummary(null)).toEqual({ kind: "none" });
  });

  test("reads back a summary that was stringified", () => {
    expect(parseStoredChangeSummary(stringifyChangeSummary(SUMMARY))).toEqual({
      kind: "summary",
      summary: SUMMARY,
    });
  });

  test("reads a summary of before the lines of production code were counted", () => {
    const { productionLines: _productionLines, ...before } = SUMMARY;

    expect(parseStoredChangeSummary(JSON.stringify(before))).toEqual({
      kind: "summary",
      summary: { ...before, productionLines: null },
    });
  });

  test("reads a summary without flags", () => {
    const empty = { ...SUMMARY, flags: [] };

    expect(parseStoredChangeSummary(JSON.stringify(empty))).toEqual({
      kind: "summary",
      summary: empty,
    });
  });

  test("leaves out only the kinds that are no longer counted", () => {
    const flags = [{ kind: "test_changed", count: 1 }, ...SUMMARY.flags];

    expect(
      parseStoredChangeSummary(JSON.stringify({ ...SUMMARY, flags })),
    ).toEqual({ kind: "summary", summary: SUMMARY });
  });

  test.each([
    ["text that is not JSON", "{"],
    ["a JSON value that is not an object", "[]"],
    ["a missing key", JSON.stringify({ ...SUMMARY, fileCount: undefined })],
    ["an extra key", JSON.stringify({ ...SUMMARY, paths: ["a"] })],
    ["a negative count", JSON.stringify({ ...SUMMARY, addedLines: -1 })],
    ["a fractional count", JSON.stringify({ ...SUMMARY, fileCount: 1.5 })],
    [
      "an extra key in a flag",
      JSON.stringify({
        ...SUMMARY,
        flags: [{ kind: "dependencies", count: 1, paths: ["a"] }],
      }),
    ],
  ])("reports a stored value as unreadable (%s)", (_case, text) => {
    expect(parseStoredChangeSummary(text)).toEqual({ kind: "unreadable" });
  });
});
