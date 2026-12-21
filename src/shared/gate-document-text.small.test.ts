import { describe, expect, test } from "bun:test";

import { GATE_DOCUMENT_NAMES as SERVER_NAMES } from "@/server/domain/gate-document";
import {
  approvalHintOf,
  approveLabelOf,
  byDocument,
  DESIGN_SECTION_LABELS,
  designLine,
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENT_TEXTS,
  gateWithheldText,
  orderedSplitChildren,
  proposesSplit,
  REQUIREMENTS_SECTION_LABELS,
  requirementsLine,
  splitCriteriaText,
  splitDependsText,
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

const SPLIT_CHILD = {
  title: "Child",
  description: "What the child does",
  criteria: [1],
  order: 1,
  dependsOn: [],
};

describe("designLine", () => {
  test("names the count of the files and of the open points", () => {
    expect(designLine({ files: ["a", "b"], openQuestions: ["q"] })).toBe(
      "設計: ファイル2件、決まっていない点1件",
    );
  });

  test("names only the files when no point is open", () => {
    expect(designLine({ files: ["a"], openQuestions: [] })).toBe(
      "設計: ファイル1件",
    );
  });

  test("names only the open points when no file is named", () => {
    expect(designLine({ files: [], openQuestions: ["q", "r"] })).toBe(
      "設計: 決まっていない点2件",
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

  test("names the count of the children first when the design splits the item", () => {
    expect(
      designLine({
        files: ["a"],
        openQuestions: [],
        split: {
          children: [SPLIT_CHILD, { ...SPLIT_CHILD, order: 2 }],
          noSplitReason: "",
        },
      }),
    ).toBe("設計: 子2件に分ける案、ファイル1件");
  });

  test("does not name a split that keeps the item whole", () => {
    expect(
      designLine({
        files: [],
        openQuestions: [],
        split: { children: [], noSplitReason: "SECRET" },
      }),
    ).toBe("設計: 記録あり");
  });
});

describe("the split of a design", () => {
  const withSplit = (children: readonly (typeof SPLIT_CHILD)[]) => ({
    document: "design" as const,
    content: { split: { children, noSplitReason: "" } },
  });

  test("tells whether the design proposes children", () => {
    expect([
      proposesSplit({ split: null }),
      proposesSplit({ split: { children: [], noSplitReason: "Small" } }),
      proposesSplit({ split: { children: [SPLIT_CHILD], noSplitReason: "" } }),
    ]).toEqual([false, false, true]);
  });

  test("names the approval after splitting only when the design proposes children", () => {
    expect([
      approveLabelOf(withSplit([SPLIT_CHILD])),
      approveLabelOf(withSplit([])),
      approveLabelOf({ document: "design", content: { split: null } }),
      approveLabelOf({ document: "requirements" }),
    ]).toEqual([
      "分けて進める",
      "この設計で進める",
      "この設計で進める",
      "この要件で進める",
    ]);
  });

  test("hints the approval after splitting only when the design proposes children", () => {
    expect([
      approvalHintOf(withSplit([SPLIT_CHILD])),
      approvalHintOf(withSplit([])),
      approvalHintOf({ document: "requirements" }),
    ]).toEqual([
      "承認は、画面の「分けて進める」で行います",
      "承認は、画面の「この設計で進める」で行います",
      "承認は、画面の「この要件で進める」で行います",
    ]);
  });

  test("names the criteria in order, once each", () => {
    expect(splitCriteriaText([5, 1, 4, 1])).toBe("要件 1、4、5");
  });

  test("names the earlier children in order, once each", () => {
    expect([splitDependsText([2, 1, 2]), splitDependsText([])]).toEqual([
      "1番目、2番目の後",
      undefined,
    ]);
  });

  test("orders the children by their order", () => {
    expect(
      orderedSplitChildren({
        children: [
          { ...SPLIT_CHILD, order: 2 },
          { ...SPLIT_CHILD, order: 1 },
        ],
      }).map((child) => child.order),
    ).toEqual([1, 2]);
  });
});

describe("requirementsLine", () => {
  test("names the count of the criteria and of the open points", () => {
    expect(
      requirementsLine({
        acceptanceCriteria: ["a", "b", "c"],
        openQuestions: ["q"],
      }),
    ).toBe("要件: 受け入れ条件3件、決まっていない点1件");
  });

  test("names only the criteria when no point is open", () => {
    expect(
      requirementsLine({ acceptanceCriteria: ["a"], openQuestions: [] }),
    ).toBe("要件: 受け入れ条件1件");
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
