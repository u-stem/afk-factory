import { describe, expect, test } from "bun:test";

import {
  type ReportData,
  reportLayoutOf,
} from "@/client/features/work-items/lib/investigation-result";
import {
  findingId,
  hasOverviewChapter,
  NO_OUTLINE,
  outlineEntriesFor,
  reportOutlineOf,
  sameOutline,
} from "@/client/features/work-items/lib/report-outline";

const FULL: ReportData = {
  overview: "概要です。",
  conclusion: "結論です。",
  confidence: "medium",
  confidenceReason: "読んだが、動かしていない。",
  findings: [
    { title: "調査1", body: "本文1", references: [] },
    { title: "調査2 の `foo()`", body: "本文2", references: [] },
  ],
  scope: ["範囲1"],
  unverified: ["未確認1"],
  nextSteps: ["次の一手1"],
  unstructured: false,
  truncated: false,
};

const BARE: ReportData = {
  ...FULL,
  scope: [],
  unverified: [],
  nextSteps: [],
  findings: [],
};

function outline(report: ReportData) {
  return reportOutlineOf(reportLayoutOf(report));
}

function ids(report: ReportData): string[] {
  return outline(report).map((entry) => entry.id);
}

describe("reportOutlineOf", () => {
  test("lists the chapters and their sub-sections in the order they are shown", () => {
    expect(ids(FULL)).toEqual([
      "report-overview",
      "report-scope",
      "report-conclusion",
      "report-unverified",
      "report-next-steps",
      "report-findings",
      "report-finding-0",
      "report-finding-1",
    ]);
  });

  test("puts the chapters on the first level and the sub-sections on the second", () => {
    expect(outline(FULL).map((entry) => entry.level)).toEqual([
      1, 2, 1, 2, 2, 1, 2, 2,
    ]);
  });

  test("names the chapters and the sub-sections", () => {
    expect(
      outline({ ...FULL, findings: [] }).map((entry) => entry.label),
    ).toEqual([
      [{ text: "概要", code: false }],
      [{ text: "調べた範囲", code: false }],
      [{ text: "結論", code: false }],
      [{ text: "確かめていないこと", code: false }],
      [{ text: "次の一手", code: false }],
    ]);
  });

  test("labels a finding with its title, keeping the names in code", () => {
    expect(outline(FULL).at(-1)?.label).toEqual([
      { text: "調査2 の ", code: false },
      { text: "foo()", code: true },
    ]);
  });

  test("leaves out the sub-sections without items", () => {
    expect(ids({ ...FULL, scope: [], unverified: [], nextSteps: [] })).toEqual([
      "report-overview",
      "report-conclusion",
      "report-findings",
      "report-finding-0",
      "report-finding-1",
    ]);
  });

  test("leaves out the chapter of the findings when there are none", () => {
    expect(ids({ ...FULL, findings: [] })).not.toContain("report-findings");
  });

  test("keeps the index of a finding when the one before it has no title", () => {
    expect(
      ids({
        ...FULL,
        findings: [
          { title: "", body: "本文", references: [] },
          { title: "題", body: "本文", references: [] },
        ],
      }),
    ).toContain("report-finding-1");
  });

  test("leaves out the entry of a finding without a title", () => {
    expect(
      ids({
        ...FULL,
        findings: [{ title: "", body: "本文", references: [] }],
      }),
    ).not.toContain("report-finding-0");
  });

  test("leaves out the chapter of the overview when there is neither an overview nor a scope", () => {
    expect(ids({ ...FULL, overview: null, scope: [] })).not.toContain(
      "report-overview",
    );
  });

  test("keeps the chapter of the overview for a scope without an overview", () => {
    expect(ids({ ...FULL, overview: null })).toContain("report-overview");
  });

  test("is empty for an unstructured report", () => {
    expect(outline({ ...FULL, overview: null, unstructured: true })).toEqual(
      [],
    );
  });

  test("is empty when the report has only the overview and the conclusion", () => {
    expect(outline(BARE)).toEqual([]);
  });

  test("is shown from three entries", () => {
    expect(ids({ ...BARE, scope: ["範囲1"] })).toEqual([
      "report-overview",
      "report-scope",
      "report-conclusion",
    ]);
  });

  test("is shown for the three chapters of a report whose findings have no title", () => {
    expect(
      ids({
        ...BARE,
        findings: [{ title: "", body: "本文", references: [] }],
      }),
    ).toEqual(["report-overview", "report-conclusion", "report-findings"]);
  });
});

describe("hasOverviewChapter", () => {
  test("is false for an unstructured report", () => {
    expect(
      hasOverviewChapter(
        reportLayoutOf({ ...FULL, overview: null, unstructured: true }),
      ),
    ).toBe(false);
  });
});

describe("findingId", () => {
  test("is made from the index of the finding", () => {
    expect(findingId(2)).toBe("report-finding-2");
  });
});

describe("sameOutline", () => {
  test("is true for the same array", () => {
    const entries = outline(FULL);

    expect(sameOutline(entries, entries)).toBe(true);
  });

  test("is true for an outline built again from the same report", () => {
    expect(sameOutline(outline(FULL), outline(structuredClone(FULL)))).toBe(
      true,
    );
  });

  test("is false when an entry is added", () => {
    expect(sameOutline(outline(FULL), outline({ ...FULL, scope: [] }))).toBe(
      false,
    );
  });

  test("is false when the title of a finding changes", () => {
    const changed = {
      ...FULL,
      findings: [
        { title: "別の調査", body: "本文1", references: [] },
        { title: "調査2 の `foo()`", body: "本文2", references: [] },
      ],
    };

    expect(sameOutline(outline(FULL), outline(changed))).toBe(false);
  });

  test("is false when only the name in code of a title changes", () => {
    const changed = {
      ...FULL,
      findings: [
        { title: "調査1", body: "本文1", references: [] },
        { title: "調査2 の `bar()`", body: "本文2", references: [] },
      ],
    };

    expect(sameOutline(outline(FULL), outline(changed))).toBe(false);
  });

  test("is false when a title changes only in being code", () => {
    const changed = {
      ...FULL,
      findings: [
        { title: "調査1", body: "本文1", references: [] },
        { title: "調査2 の foo()", body: "本文2", references: [] },
      ],
    };

    expect(sameOutline(outline(FULL), outline(changed))).toBe(false);
  });

  test("is false when only the level of an entry differs", () => {
    const [first, ...rest] = outline(FULL);
    const changed =
      first === undefined ? rest : [{ ...first, level: 2 as const }, ...rest];

    expect(sameOutline(outline(FULL), changed)).toBe(false);
  });

  test("is false when only the id of an entry differs", () => {
    const [first, ...rest] = outline(FULL);
    const changed =
      first === undefined ? rest : [{ ...first, id: "other" }, ...rest];

    expect(sameOutline(outline(FULL), changed)).toBe(false);
  });
});

describe("outlineEntriesFor", () => {
  const VIEW = { kind: "report", runId: "run-1", report: FULL } as const;

  test("builds the outline of the report that the tab shows", () => {
    expect(outlineEntriesFor(VIEW, null)).toEqual(outline(FULL));
  });

  test("builds the outline when another report failed to render", () => {
    expect(outlineEntriesFor(VIEW, "run-0")).toEqual(outline(FULL));
  });

  test("has no outline when the report fell back to plain text", () => {
    expect(outlineEntriesFor(VIEW, "run-1")).toBe(NO_OUTLINE);
  });

  test("has no outline for a report that could not be read", () => {
    expect(outlineEntriesFor({ kind: "unreadable" }, null)).toBe(NO_OUTLINE);
  });

  test("has no outline when there is no report", () => {
    expect(outlineEntriesFor({ kind: "empty" }, null)).toBe(NO_OUTLINE);
  });
});
