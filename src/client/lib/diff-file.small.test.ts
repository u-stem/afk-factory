import { describe, expect, test } from "bun:test";

import {
  buildDiffFile,
  type DiffFile,
  expandButtonLabel,
  hasHiddenLines,
  HIGHLIGHT_MAX_CHARS,
  highlightsSyntax,
} from "@/client/lib/diff-file";

// 1 行目から n 行目まで、`key<i>: <i>` の行を並べた YAML。
function lines(count: number, changed?: number): string {
  return Array.from({ length: count }, (_, index) => {
    const number = index + 1;
    return `key${number}: ${number === changed ? "changed" : number}\n`;
  }).join("");
}

// 隠れていない行の数。ハンクの見出しの行は数えない。
function visibleLines(file: DiffFile): number {
  let count = 0;
  for (let index = 0; index < file.unifiedLineLength; index++) {
    if (file.getUnifiedLine(index).isHidden !== true) count++;
  }
  return count;
}

describe("buildDiffFile", () => {
  test("shows three lines around a change", () => {
    const file = buildDiffFile("a.yml", lines(20), lines(20, 10));

    // 前後 3 行ずつと、消した行と足した行。
    expect(visibleLines(file)).toBe(8);
  });

  test.each([
    ["yml", "a.yml"],
    ["yaml", "a.YAML"],
  ])("highlights a YAML file before drawing (%s)", (_case, path) => {
    const file = buildDiffFile(path, "a: 1\n", "a: 2\n");

    expect(file.getNewSyntaxLine(1)?.template).toContain("hljs-attr");
  });

  test("leaves a large YAML file plain", () => {
    const large = `a: ${"x".repeat(HIGHLIGHT_MAX_CHARS)}\n`;

    const file = buildDiffFile("a.yml", large, "a: 2\n");

    expect(file.getNewSyntaxLine(1)).toBeUndefined();
  });

  test("leaves other files plain", () => {
    const file = buildDiffFile("a.sh", "echo 1\n", "echo 2\n");

    expect(file.getNewSyntaxLine(1)).toBeUndefined();
  });

  test.each([
    ["YAML", "a.yml"],
    ["plain", "a.txt"],
  ])("keeps markup in the content as text (%s)", (_case, path) => {
    const file = buildDiffFile(path, "", "<img src=x onerror=alert(1)>\n");

    expect(
      file.getNewSyntaxLine(1)?.template ?? file.getNewPlainLine(1).template,
    ).not.toContain("<img");
  });
});

describe("highlightsSyntax", () => {
  const AT_LIMIT = "x".repeat(HIGHLIGHT_MAX_CHARS);
  const OVER_LIMIT = `${AT_LIMIT}x`;

  test.each<[string, string, string, string, boolean]>([
    ["a small YAML file", "a.yml", "a: 1\n", "a: 2\n", true],
    ["a YAML file at the limit", "a.yaml", AT_LIMIT, AT_LIMIT, true],
    ["a large file before", "a.yml", OVER_LIMIT, "", false],
    ["a large file after", "a.yml", "", OVER_LIMIT, false],
    ["another language", "a.sh", "", "echo 1\n", false],
  ])(
    "colours only small YAML files (%s)",
    (_case, path, before, after, highlighted) => {
      expect(highlightsSyntax(path, { before, after })).toBe(highlighted);
    },
  );
});

describe("hasHiddenLines", () => {
  test("tells that lines are left to expand", () => {
    expect(
      hasHiddenLines(buildDiffFile("a.yml", lines(20), lines(20, 10))),
    ).toBe(true);
  });

  test("tells that nothing is left after expanding all", () => {
    const file = buildDiffFile("a.yml", lines(20), lines(20, 10));

    file.onAllExpand("unified");

    expect(hasHiddenLines(file)).toBe(false);
  });

  test("tells that a new file has nothing to expand", () => {
    expect(hasHiddenLines(buildDiffFile("a.yml", "", lines(20)))).toBe(false);
  });
});

describe("expandButtonLabel", () => {
  test.each([
    ["Expand Up", "上へ広げる"],
    ["Expand Down", "下へ広げる"],
    ["Expand All", "すべて広げる"],
  ])("names the expand button in Japanese (%s)", (title, label) => {
    expect(expandButtonLabel(title)).toBe(label);
  });

  test.each([
    ["unknown", "Collapse"],
    ["missing", undefined],
  ])("leaves an unknown button alone (%s)", (_case, title) => {
    expect(expandButtonLabel(title)).toBeUndefined();
  });
});
