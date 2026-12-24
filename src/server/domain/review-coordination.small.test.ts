import { describe, expect, test } from "bun:test";

import {
  REVIEW_REPORT_LIMITS,
  type ReviewFinding,
  type ReviewReport,
} from "@/server/domain/pull-request-review";
import {
  applyCoordination,
  combineReports,
  type CoordinationAnswer,
  DROP_REASON_MAX,
} from "@/server/domain/review-coordination";

const finding = (
  title: string,
  over: Partial<ReviewFinding> = {},
): ReviewFinding => ({
  path: "src/a.ts",
  line: 1,
  label: "nits",
  depth: null,
  aspect: null,
  title,
  body: "",
  checked: [],
  ...over,
});

const ONE = finding("One", { label: "must", aspect: "impact" });
const TWO = finding("Two", { aspect: "security" });
const THREE = finding("Three", { label: "imo", aspect: "design" });
const FINDINGS = [ONE, TWO, THREE];
const LINES = new Map([["src/guard.ts", 3]]);

const drop = (
  number: number,
  over: Partial<CoordinationAnswer["dropped"][number]> = {},
): CoordinationAnswer["dropped"][number] => ({
  number,
  reason: "It cannot happen.",
  path: null,
  line: null,
  ...over,
});

const apply = (answer: Partial<CoordinationAnswer>) =>
  applyCoordination(FINDINGS, { merged: [], dropped: [], ...answer }, LINES);

const titles = (findings: readonly ReviewFinding[]) =>
  findings.map(({ title }) => title);

describe("applyCoordination", () => {
  test("keeps every finding that the answer does not mention", () => {
    expect(apply({})).toEqual({ findings: FINDINGS, dropped: [] });
  });

  test("drops a small finding for a reason alone", () => {
    expect(apply({ dropped: [drop(2)] })).toEqual({
      findings: [ONE, THREE],
      dropped: [
        { finding: TWO, reason: "It cannot happen.", path: null, line: null },
      ],
    });
  });

  test("drops a must finding with a place that exists", () => {
    expect(
      apply({ dropped: [drop(1, { path: "src/guard.ts", line: 3 })] }).dropped,
    ).toEqual([
      {
        finding: ONE,
        reason: "It cannot happen.",
        path: "src/guard.ts",
        line: 3,
      },
    ]);
  });

  test.each([
    ["no place", {}],
    ["no line", { path: "src/guard.ts" }],
    ["a file that does not exist", { path: "src/gone.ts", line: 1 }],
    ["a line past the end", { path: "src/guard.ts", line: 4 }],
    ["line 0", { path: "src/guard.ts", line: 0 }],
    ["half a line", { path: "src/guard.ts", line: 1.5 }],
  ])("keeps a must finding for %s", (_name, place) => {
    expect(titles(apply({ dropped: [drop(1, place)] }).findings)).toEqual([
      "One",
      "Two",
      "Three",
    ]);
  });

  test("records no place that does not exist for a small finding", () => {
    expect(
      apply({ dropped: [drop(2, { path: "src/gone.ts", line: 1 })] }).dropped,
    ).toMatchObject([{ path: null, line: null }]);
  });

  test("keeps a finding without a reason to drop it", () => {
    expect(apply({ dropped: [drop(2, { reason: " \n" })] }).dropped).toEqual(
      [],
    );
  });

  test("drops a finding once, and ignores a number that does not exist", () => {
    expect(
      titles(
        apply({ dropped: [drop(2), drop(2), drop(9)] }).dropped.map(
          (one) => one.finding,
        ),
      ),
    ).toEqual(["Two"]);
  });

  test("cuts a long reason", () => {
    const [dropped] = apply({
      dropped: [drop(2, { reason: "x".repeat(DROP_REASON_MAX * 2) })],
    }).dropped;

    // 省いた印の1文字が付く。
    expect(dropped?.reason).toHaveLength(DROP_REASON_MAX + 1);
  });

  test("keeps the finding with the strongest label of a group", () => {
    expect(
      titles(
        apply({ merged: [{ keep: 3, duplicates: [1, 2], aspect: "impact" }] })
          .findings,
      ),
    ).toEqual(["One"]);
  });

  test("keeps the named finding among those with the same label", () => {
    const same = [finding("A"), finding("B")];

    expect(
      titles(
        applyCoordination(
          same,
          { merged: [{ keep: 2, duplicates: [1], aspect: null }], dropped: [] },
          LINES,
        ).findings,
      ),
    ).toEqual(["B"]);
  });

  test.each([
    ["the answered aspect when a finding of the group has it", "security"],
    ["the first aspect of the group otherwise", "ui"],
  ] as const)("gives a group %s", (_name, aspect) => {
    expect(
      apply({ merged: [{ keep: 1, duplicates: [2], aspect }] }).findings[0]
        ?.aspect,
    ).toBe(aspect === "ui" ? "impact" : "security");
  });

  test("gives a group without any aspect none", () => {
    expect(
      applyCoordination(
        [finding("A"), finding("B")],
        { merged: [{ keep: 1, duplicates: [2], aspect: "ui" }], dropped: [] },
        LINES,
      ).findings[0]?.aspect,
    ).toBeNull();
  });

  test.each([
    ["a finding with itself", [{ keep: 1, duplicates: [1], aspect: null }]],
    [
      "with a finding that does not exist",
      [{ keep: 1, duplicates: [9], aspect: null }],
    ],
  ])("does not merge %s", (_name, merged) => {
    expect(apply({ merged }).findings).toEqual(FINDINGS);
  });

  test("does not merge a dropped finding", () => {
    expect(
      apply({
        merged: [{ keep: 3, duplicates: [2], aspect: null }],
        dropped: [drop(2)],
      }).findings,
    ).toEqual([ONE, THREE]);
  });

  test("uses a finding in one group only", () => {
    expect(
      titles(
        apply({
          merged: [
            { keep: 1, duplicates: [2], aspect: null },
            { keep: 1, duplicates: [3], aspect: null },
          ],
        }).findings,
      ),
    ).toEqual(["One", "Three"]);
  });
});

describe("combineReports", () => {
  const FACTS = {
    headSha: "a".repeat(40),
    mode: "read_only",
    executed: false,
    ranCommand: false,
    stopReason: null,
    ciFailed: false,
    aspects: ["acceptance", "impact", "design"],
  } as const;
  const report = (over: Partial<ReviewReport>): ReviewReport => ({
    outcome: "reviewed",
    stopReason: null,
    summary: "Base.",
    findings: [],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: ["acceptance", "impact"],
    headSha: FACTS.headSha,
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
    ...over,
  });
  const BASE = report({ findings: [ONE] });
  const DESIGN = report({
    summary: "Design.",
    aspects: ["design"],
    findings: [THREE],
  });

  test("uses the summary and the findings of the coordinator", () => {
    expect(
      combineReports(
        [BASE, DESIGN],
        { summary: "All in all.", findings: [ONE] },
        FACTS,
      ),
    ).toMatchObject({
      summary: "All in all.",
      findings: [{ title: "One" }],
      aspects: FACTS.aspects,
    });
  });

  test("joins the summaries and the findings without a coordinator", () => {
    expect(combineReports([BASE, DESIGN], null, FACTS)).toMatchObject({
      summary: "Base.\n\n`design`: Design.",
      findings: [{ title: "One" }, { title: "Three" }],
    });
  });

  test("names no aspect for a report that has none", () => {
    expect(
      combineReports([BASE, { ...DESIGN, aspects: null }], null, FACTS)
        ?.summary,
    ).toBe("Base.\n\n: Design.");
  });

  test("takes what was checked from each report in turn, once each, up to the limit", () => {
    const many = Array.from(
      { length: REVIEW_REPORT_LIMITS.checked },
      (_, index) => `b${index}`,
    );
    const combined = combineReports(
      [
        report({ checked: many }),
        report({ checked: ["d0", "b0"], unverified: ["u"] }),
      ],
      null,
      FACTS,
    );

    expect([
      combined?.checked.slice(0, 4),
      combined?.checked.length,
      combined?.unverified,
      combined?.truncated,
    ]).toEqual([
      ["b0", "d0", "b1", "b2"],
      REVIEW_REPORT_LIMITS.checked,
      ["u"],
      false,
    ]);
  });

  test("stays marked as cut when a report was cut", () => {
    expect(
      combineReports([BASE, { ...DESIGN, truncated: true }], null, FACTS)
        ?.truncated,
    ).toBe(true);
  });

  test("has no report without a summary", () => {
    expect(
      combineReports([BASE], { summary: "", findings: [] }, FACTS),
    ).toBeUndefined();
  });
});
