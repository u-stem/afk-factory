import { describe, expect, test } from "bun:test";

import { emptyReport, narrowReport, parseReport } from "./report";

const PATH = "src/server/domain/a.ts";
const LINES = new Map([[PATH, new Set([2, 3])]]);

function reportOf(
  start: [number, number],
  end: [number, number],
  mutatorName = "Regex",
  path = PATH,
) {
  return {
    schemaVersion: "1.0",
    files: {
      [path]: {
        language: "typescript",
        source: "",
        mutants: [
          {
            id: "1",
            status: "Survived",
            mutatorName,
            location: {
              start: { line: start[0], column: start[1] },
              end: { line: end[0], column: end[1] },
            },
          },
        ],
      },
    },
  };
}

describe("narrowReport", () => {
  test.each([
    ["one line", reportOf([2, 1], [2, 9])],
    ["all changed lines", reportOf([2, 1], [3, 9])],
    ["ends before the next line", reportOf([3, 1], [4, 1])],
  ])(
    "keeps a mutant inside the changed lines as it is (%s)",
    (_case, report) => {
      expect(narrowReport(report, LINES)).toEqual(report);
    },
  );

  test.each([
    ["starts before", reportOf([1, 1], [2, 9])],
    ["ends after", reportOf([3, 1], [4, 2])],
    ["another file", reportOf([2, 1], [2, 9], "Regex", "src/server/b.ts")],
    ["a string", reportOf([2, 1], [2, 9], "StringLiteral")],
  ])("drops the other mutants (%s)", (_case, report) => {
    expect(narrowReport(report, LINES).files).toEqual({});
  });
});

describe("narrowReport with a gap between the changed lines", () => {
  test("drops a mutant that spans an unchanged line", () => {
    const lines = new Map([[PATH, new Set([2, 4])]]);
    expect(narrowReport(reportOf([2, 1], [4, 9]), lines).files).toEqual({});
  });
});

describe("parseReport", () => {
  test("rejects a report without files", () => {
    expect(() => parseReport("{}")).toThrow();
  });

  test("reads the empty report", () => {
    expect(parseReport(JSON.stringify(emptyReport()))).toEqual(emptyReport());
  });
});
