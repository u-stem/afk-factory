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
  withUnread,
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
  path: "src/guard.ts",
  line: 3,
  ...over,
});

const apply = (answer: Partial<CoordinationAnswer>) =>
  applyCoordination(FINDINGS, { merged: [], dropped: [], ...answer }, LINES);

const titles = (findings: readonly ReviewFinding[]) =>
  findings.map(({ title }) => title);

describe("applyCoordination", () => {
  test("keeps every finding that the answer does not mention", () => {
    expect(apply({})).toEqual({
      findings: FINDINGS,
      dropped: [],
      merged: [],
    });
  });

  test("drops a finding with a reason and a place that exists", () => {
    expect(apply({ dropped: [drop(1)] })).toEqual({
      findings: [TWO, THREE],
      dropped: [
        {
          finding: ONE,
          reason: "It cannot happen.",
          path: "src/guard.ts",
          line: 3,
        },
      ],
      merged: [],
    });
  });

  test.each([
    ["no place", { path: null, line: null }],
    ["no file", { path: null }],
    ["no line", { line: null }],
    ["a file that does not exist", { path: "src/gone.ts", line: 1 }],
    ["a line past the end", { path: "src/guard.ts", line: 4 }],
    ["line 0", { path: "src/guard.ts", line: 0 }],
    ["half a line", { path: "src/guard.ts", line: 1.5 }],
  ])("keeps a finding of any label for %s", (_name, place) => {
    expect(
      apply({ dropped: [drop(1, place), drop(3, place)] }).findings,
    ).toEqual(FINDINGS);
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

  test("records what was merged into what, as the readers wrote it", () => {
    expect(
      apply({ merged: [{ keep: 3, duplicates: [1, 2], aspect: "design" }] })
        .merged,
    ).toEqual([{ kept: ONE, duplicates: [THREE, TWO] }]);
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

  const many = (name: string, length: number) =>
    Array.from({ length }, (_, index) => `${name}${index}`);

  test("takes what was checked from each report in turn, once each, up to the limit", () => {
    const { checked } = REVIEW_REPORT_LIMITS;
    const combined = combineReports(
      [
        report({ checked: many("b", checked) }),
        report({ checked: ["d0", "b0"] }),
      ],
      null,
      FACTS,
    );

    expect([
      combined?.checked.slice(0, 4),
      combined?.checked.length,
      combined?.truncated,
    ]).toEqual([["b0", "d0", "b1", "b2"], checked, false]);
  });

  test("keeps every line of the impact, wherever a reader wrote it", () => {
    const impact = ["**影響**: a", "影響: b", "**影響**: c"];
    const { checked } = REVIEW_REPORT_LIMITS;
    const combined = combineReports(
      [
        report({ checked: [...many("b", checked), ...impact] }),
        report({ checked: many("d", checked) }),
      ],
      null,
      FACTS,
    );

    expect(combined?.checked.slice(0, 3)).toEqual(impact);
  });

  test("keeps the problems from before the change right after the impact lines", () => {
    const earlier = ["**前からある問題**: a", "前からある問題: b"];
    const { checked } = REVIEW_REPORT_LIMITS;
    const combined = combineReports(
      [
        report({ checked: many("b", checked) }),
        report({ checked: [...many("d", checked), ...earlier, "**影響**: c"] }),
      ],
      null,
      FACTS,
    );

    expect(combined?.checked.slice(0, 3)).toEqual(["**影響**: c", ...earlier]);
  });

  test("marks the report as cut when something unverified does not fit", () => {
    const { unverified } = REVIEW_REPORT_LIMITS;
    const lists = [many("b", unverified), many("d", unverified)];

    expect(
      [lists.slice(0, 1), lists].map((each) => {
        const combined = combineReports(
          each.map((one) => report({ unverified: one })),
          null,
          FACTS,
        );
        return [combined?.unverified.slice(0, 2), combined?.truncated];
      }),
    ).toEqual([
      [["b0", "b1"], false],
      [["b0", "d0"], true],
    ]);
  });

  test("does not lose all the findings of one reader to the limit", () => {
    const { findings } = REVIEW_REPORT_LIMITS;
    const combined = combineReports(
      ["B", "D"].map((name) =>
        report({
          findings: many(name, findings).map((title) => finding(title)),
        }),
      ),
      null,
      FACTS,
    );

    expect([
      combined?.findings.filter(({ title }) => title.startsWith("D")).length,
      combined?.truncated,
    ]).toEqual([findings / 2, true]);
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

describe("withUnread", () => {
  const REPORT = combineReports(
    [
      {
        outcome: "reviewed",
        stopReason: null,
        summary: "Base.",
        findings: [],
        unverified: ["u"],
        checked: [],
        ciFailed: false,
        aspects: ["acceptance", "impact"],
        headSha: "a".repeat(40),
        mode: "read_only",
        executed: false,
        ranPrCode: null,
        previous: null,
        unstructured: false,
        truncated: false,
      },
    ],
    null,
    {
      headSha: "a".repeat(40),
      mode: "read_only",
      executed: false,
      ranCommand: false,
      stopReason: null,
      ciFailed: false,
      aspects: ["acceptance", "impact"],
    },
  );

  test("says first which stances were not read, and nothing when all were", () => {
    expect(
      ([[], ["design", "security"]] as const).map(
        (unread) => REPORT && withUnread(REPORT, unread).unverified,
      ),
    ).toEqual([
      ["u"],
      ["次の立場では、読み終えられませんでした: 設計した人、攻撃する人", "u"],
    ]);
  });
});
