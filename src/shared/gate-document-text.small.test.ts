import { describe, expect, test } from "bun:test";

import { GATE_DOCUMENT_NAMES as SERVER_NAMES } from "@/server/domain/gate-document";
import {
  byDocument,
  DESIGN_SECTION_LABELS,
  designLine,
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENT_TEXTS,
  gateWithheldText,
  REQUIREMENTS_SECTION_LABELS,
  requirementsLine,
} from "@/shared/gate-document-text";

describe("byDocument", () => {
  test.each(GATE_DOCUMENT_NAMES)("calls only the case of %s", (document) => {
    const called: string[] = [];

    byDocument(document, {
      requirements: () => called.push("requirements"),
      design: () => called.push("design"),
    });

    expect(called).toEqual([document]);
  });

  test("returns what the case returns", () => {
    expect(
      byDocument("requirements", {
        requirements: () => "one",
        design: () => 2,
      }),
    ).toBe("one");
  });
});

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

describe("requirementsLine", () => {
  test("names the count of the criteria and of the open points", () => {
    expect(
      requirementsLine({
        acceptanceCriteria: ["a", "b", "c"],
        openQuestions: ["q"],
      }),
    ).toBe("要件: 受け入れ条件 3 件、決まっていない点 1 件");
  });

  test("names only the criteria when no point is open", () => {
    expect(
      requirementsLine({ acceptanceCriteria: ["a"], openQuestions: [] }),
    ).toBe("要件: 受け入れ条件 1 件");
  });

  test("does not put the text of the agent in the line", () => {
    expect(
      requirementsLine({
        acceptanceCriteria: ["SECRET criterion"],
        openQuestions: ["SECRET?"],
      }),
    ).not.toContain("SECRET");
  });
});

describe("the words of the documents", () => {
  test("names the requirements and the design", () => {
    expect([
      GATE_DOCUMENT_TEXTS.requirements.label,
      GATE_DOCUMENT_TEXTS.design.label,
    ]).toEqual(["要件", "設計"]);
  });

  test("names the four sections of the requirements", () => {
    expect(Object.values(REQUIREMENTS_SECTION_LABELS)).toEqual([
      "要約",
      "受け入れ条件",
      "対象外",
      "決まっていない点",
    ]);
  });

  test("names the four sections of the design", () => {
    expect(Object.values(DESIGN_SECTION_LABELS)).toEqual([
      "要約",
      "方針",
      "変える見込みのファイル",
      "決まっていない点",
    ]);
  });

  test.each([
    ["requirements", "要件は端末でないため出していません"],
    ["design", "設計は端末でないため出していません"],
  ] as const)(
    "tells how to read the %s that is withheld",
    (document, start) => {
      expect(gateWithheldText(document, 12)).toBe(
        `${start}。端末で afkctl show 12 を開いて読んでください`,
      );
    },
  );

  test("names the documents as the server does", () => {
    expect(GATE_DOCUMENT_NAMES).toEqual(SERVER_NAMES);
  });
});
