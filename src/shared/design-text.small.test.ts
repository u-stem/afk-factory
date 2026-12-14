import { describe, expect, test } from "bun:test";

import {
  DESIGN_LABEL,
  DESIGN_SECTION_LABELS,
  designLine,
  designWithheldText,
} from "@/shared/design-text";

describe("designLine", () => {
  test("names the count of the files and of the open points", () => {
    expect(designLine({ files: ["a", "b"], openQuestions: ["q"] })).toBe(
      "設計: ファイル 2 件、決まっていない点 1 件",
    );
  });

  test("names only the files when no point is open", () => {
    expect(designLine({ files: ["a"], openQuestions: [] })).toBe(
      "設計: ファイル 1 件",
    );
  });

  test("names only the open points when no file is named", () => {
    expect(designLine({ files: [], openQuestions: ["q", "r"] })).toBe(
      "設計: 決まっていない点 2 件",
    );
  });

  test("says that a design is recorded when there is neither", () => {
    expect(designLine({ files: [], openQuestions: [] })).toBe("設計: 記録あり");
  });

  test("does not put the text of the agent in the line", () => {
    expect(
      designLine({ files: ["SECRET/path.ts"], openQuestions: ["SECRET?"] }),
    ).not.toContain("SECRET");
  });
});

describe("the words of the design", () => {
  test("names the design", () => {
    expect(DESIGN_LABEL).toBe("設計");
  });

  test("names the four sections of the design", () => {
    expect(Object.values(DESIGN_SECTION_LABELS)).toEqual([
      "要約",
      "方針",
      "変える見込みのファイル",
      "決まっていない点",
    ]);
  });

  test("tells how to read the design that is withheld", () => {
    expect(designWithheldText(12)).toContain("afkctl show 12");
  });
});
