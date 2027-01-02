import { describe, expect, test } from "bun:test";

import {
  completedFindingCount,
  consentedHead,
  FINDING_DEPTHS,
  FINDING_FIX_LIMIT,
  FINDING_LABELS,
  FINDING_VERDICTS,
  findingBodyWithChecked,
  findingFixRounds,
  findingFixRoundsBefore,
  findingMark,
  hasNoFindings,
  hasNoFindingsAndNoUnverified,
  isFindingDepth,
  isFindingLabel,
  isReviewMode,
  isReviewTrigger,
  READ_ONLY_REASONS,
  readOnlyReasonOf,
  readOnlyReasonWith,
  readsVerdict,
  replyStreak,
  REREVIEW_LIMIT,
  rereviewReadOnlyReason,
  rereviewsLeft,
  REVIEW_CONSENT_WINDOW_MS,
  REVIEW_REPORT_LIMITS,
  reviewCompletion,
  type ReviewFinding,
  reviewModeOf,
  type ReviewReport,
  type ReviewReportDraft,
  type ReviewReportFacts,
  settledPreviousFindings,
  toReviewReport,
  toReviewTriage,
  unconfinedReads,
  unreadFilesOf,
  unstructuredReviewReport,
} from "@/server/domain/pull-request-review";

const LIMITS = REVIEW_REPORT_LIMITS;

const FACTS: ReviewReportFacts = {
  headSha: "a".repeat(40),
  mode: "read_only",
  executed: false,
  ranCommand: false,
  stopReason: null,
  ciFailed: false,
  aspects: ["acceptance", "impact"],
};

function draft(overrides: Partial<ReviewReportDraft> = {}): ReviewReportDraft {
  return {
    summary: "The change reads the cache twice.",
    findings: [],
    unverified: [],
    checked: [],
    ...overrides,
  };
}

function finding(overrides: Partial<ReviewFinding> = {}): ReviewFinding {
  return {
    path: "src/cache.ts",
    line: 12,
    label: "imo",
    depth: null,
    aspect: null,
    title: "Reads the cache twice",
    body: "The second read can see a stale value.",
    checked: [],
    ...overrides,
  };
}

describe("consentedHead", () => {
  const LABELED = new Date("2026-12-09T10:00:00.000Z");
  const HEAD = "a".repeat(40);

  test("keeps the head that was read within the window after the label", () => {
    expect(
      consentedHead(
        HEAD,
        LABELED,
        new Date(LABELED.getTime() + REVIEW_CONSENT_WINDOW_MS),
      ),
    ).toBe(HEAD);
  });

  test("keeps no head that was read after the window", () => {
    expect(
      consentedHead(
        HEAD,
        LABELED,
        new Date(LABELED.getTime() + REVIEW_CONSENT_WINDOW_MS + 1),
      ),
    ).toBeNull();
  });
});

describe("readOnlyReasonOf", () => {
  const OWN = {
    authorId: "U_me",
    viewerId: "U_me",
    isCrossRepository: false,
    headSha: "a".repeat(40),
    headShaAtLabel: "a".repeat(40),
  };

  test("lets the code run for a pull request of the viewer from the same repository", () => {
    expect(readOnlyReasonOf(OWN)).toBeNull();
  });

  test("reads only a pull request of another author", () => {
    expect(readOnlyReasonOf({ ...OWN, authorId: "U_other" })).toBe(
      "other_author",
    );
  });

  test("reads only a pull request from a fork, even the viewer's own", () => {
    expect(readOnlyReasonOf({ ...OWN, isCrossRepository: true })).toBe("fork");
  });

  test("reads only a pull request whose author is not a user", () => {
    expect(readOnlyReasonOf({ ...OWN, authorId: null })).toBe("other_author");
  });

  test("reads only a pull request whose head moved after the label", () => {
    expect(readOnlyReasonOf({ ...OWN, headSha: "b".repeat(40) })).toBe(
      "head_moved",
    );
  });

  test("reads only a pull request with no record of the head at the label", () => {
    expect(readOnlyReasonOf({ ...OWN, headShaAtLabel: null })).toBe(
      "label_read_late",
    );
  });

  describe("with no record of the head at the label, but with the commit that the factory made the pull request with", () => {
    const CREATED = {
      ...OWN,
      headShaAtLabel: null,
      createdHeadSha: OWN.headSha,
    };
    const FIXED = "b".repeat(40);

    test("lets the code run while the head is still that commit", () => {
      expect(readOnlyReasonOf(CREATED)).toBeNull();
    });

    test("lets the code run after pushes of the factory that carry the consent", () => {
      expect(
        readOnlyReasonOf({
          ...CREATED,
          headSha: FIXED,
          pushes: [{ headSha: OWN.headSha, pushedSha: FIXED }],
        }),
      ).toBeNull();
    });

    test("reads only when a person pushed after it", () => {
      expect(readOnlyReasonOf({ ...CREATED, headSha: FIXED })).toBe(
        "label_read_late",
      );
    });

    test("reads only a pull request of another author", () => {
      expect(readOnlyReasonOf({ ...CREATED, authorId: "U_other" })).toBe(
        "other_author",
      );
    });

    test("reads only a pull request from a fork", () => {
      expect(readOnlyReasonOf({ ...CREATED, isCrossRepository: true })).toBe(
        "fork",
      );
    });
  });

  test("keeps to the head at the label when there is a record of it", () => {
    expect(
      readOnlyReasonOf({
        ...OWN,
        headShaAtLabel: "b".repeat(40),
        createdHeadSha: OWN.headSha,
      }),
    ).toBe("head_moved");
  });

  describe("after conflict resolutions of the factory", () => {
    const FIRST = "b".repeat(40);
    const SECOND = "c".repeat(40);
    const RESOLUTIONS = [
      { headSha: OWN.headShaAtLabel, pushedSha: FIRST },
      { headSha: FIRST, pushedSha: SECOND },
    ];
    const RESOLVED = { ...OWN, headSha: SECOND, pushes: RESOLUTIONS };

    test("lets the code run after one resolution from the consented head", () => {
      expect(readOnlyReasonOf({ ...RESOLVED, headSha: FIRST })).toBeNull();
    });

    test("lets the code run after two resolutions in a row", () => {
      expect(readOnlyReasonOf(RESOLVED)).toBeNull();
    });

    test("lets the code run after a resolution of the commit the fix run pushed", () => {
      expect(
        readOnlyReasonOf({
          ...RESOLVED,
          headShaAtLabel: "e".repeat(40),
          fixConsentedHeadSha: FIRST,
        }),
      ).toBeNull();
    });

    test("reads only when a person pushed after the resolutions", () => {
      expect(readOnlyReasonOf({ ...RESOLVED, headSha: "d".repeat(40) })).toBe(
        "head_moved",
      );
    });

    test("reads only when a person pushed before the resolution", () => {
      expect(
        readOnlyReasonOf({
          ...RESOLVED,
          pushes: [{ headSha: FIRST, pushedSha: SECOND }],
        }),
      ).toBe("head_moved");
    });

    test("reads only when there is no record of the head at the label", () => {
      expect(readOnlyReasonOf({ ...RESOLVED, headShaAtLabel: null })).toBe(
        "label_read_late",
      );
    });

    test("reads only a pull request of another author", () => {
      expect(readOnlyReasonOf({ ...RESOLVED, authorId: "U_other" })).toBe(
        "other_author",
      );
    });

    test("reads only a pull request from a fork", () => {
      expect(readOnlyReasonOf({ ...RESOLVED, isCrossRepository: true })).toBe(
        "fork",
      );
    });
  });

  describe("after a fix run", () => {
    const FIXED = "b".repeat(40);
    const AFTER_FIX = { ...OWN, headSha: FIXED, fixConsentedHeadSha: FIXED };

    test("lets the code run at the commit the fix run pushed", () => {
      expect(readOnlyReasonOf(AFTER_FIX)).toBeNull();
    });

    test("keeps the consent of the label as it is", () => {
      expect(
        readOnlyReasonOf({ ...OWN, fixConsentedHeadSha: FIXED }),
      ).toBeNull();
    });

    test("reads only when the head is not the commit the fix run pushed", () => {
      expect(readOnlyReasonOf({ ...AFTER_FIX, headSha: "c".repeat(40) })).toBe(
        "head_moved",
      );
    });

    test("reads only when no consent was added", () => {
      expect(
        readOnlyReasonOf({ ...AFTER_FIX, fixConsentedHeadSha: null }),
      ).toBe("head_moved");
    });

    test("reads only a pull request of another author", () => {
      expect(readOnlyReasonOf({ ...AFTER_FIX, authorId: "U_other" })).toBe(
        "other_author",
      );
    });

    test("reads only a pull request from a fork", () => {
      expect(readOnlyReasonOf({ ...AFTER_FIX, isCrossRepository: true })).toBe(
        "fork",
      );
    });

    test("reads only when the viewer is not known to be the author", () => {
      expect(readOnlyReasonOf({ ...AFTER_FIX, authorId: null })).toBe(
        "other_author",
      );
    });

    test("does not add the consent of the label when it is missing", () => {
      expect(
        readOnlyReasonOf({
          ...AFTER_FIX,
          headShaAtLabel: null,
          headSha: OWN.headSha,
        }),
      ).toBe("label_read_late");
    });
  });
});

describe("findingBodyWithChecked", () => {
  test.each([
    ["b", [], "b"],
    ["b", ["c", "d"], "b\n\n確認したこと:\n\n- c\n- d"],
    ["", ["c"], "確認したこと:\n\n- c"],
  ])("joins the body %p and the items %p", (body, checked, expected) => {
    expect(findingBodyWithChecked({ body, checked })).toBe(expected);
  });
});

describe("reviewCompletion", () => {
  test.each([
    ["reviewed", false, false, "complete"],
    ["reviewed", true, false, "partial"],
    ["reviewed", false, true, "partial"],
    ["stopped", false, true, "stopped"],
  ] as const)(
    "tells that %s, unstructured %s, truncated %s is %s",
    (outcome, unstructured, truncated, expected) => {
      expect(reviewCompletion({ outcome, unstructured, truncated })).toBe(
        expected,
      );
    },
  );
});

describe("toReviewReport", () => {
  test("keeps the fields of a report that fits", () => {
    expect(
      toReviewReport(
        draft({
          findings: [finding()],
          unverified: ["The tests were not run"],
        }),
        FACTS,
      ),
    ).toEqual({
      outcome: "reviewed",
      stopReason: null,
      summary: "The change reads the cache twice.",
      findings: [finding()],
      unverified: ["The tests were not run"],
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
    });
  });

  test("keeps why the review only read", () => {
    expect(
      toReviewReport(draft(), { ...FACTS, readOnlyReason: "head_moved" })
        ?.readOnlyReason,
    ).toBe("head_moved");
  });

  test("keeps what was checked as one-line items", () => {
    expect(
      toReviewReport(draft({ checked: [" a\nb ", " "] }), FACTS)?.checked,
    ).toEqual(["a b"]);
  });

  test("cuts what was checked of a finding without calling the report truncated", () => {
    const report = toReviewReport(
      draft({
        findings: [
          finding({
            checked: Array.from(
              { length: LIMITS.findingChecked + 1 },
              () => "c",
            ),
          }),
        ],
      }),
      FACTS,
    );

    expect([report?.findings[0]?.checked.length, report?.truncated]).toEqual([
      LIMITS.findingChecked,
      false,
    ]);
  });

  test("does not drop a finding to make room for what was checked of another", () => {
    const body = "b".repeat(LIMITS.findingBody);
    const item = "c".repeat(LIMITS.checkedItem);
    const report = toReviewReport(
      draft({
        findings: Array.from({ length: 9 }, () =>
          finding({ body, checked: [item, item, item, item, item] }),
        ),
      }),
      FACTS,
    );

    expect([report?.findings.length, report?.truncated]).toEqual([9, false]);
  });

  test("cuts what was checked without calling the report truncated", () => {
    const report = toReviewReport(
      draft({
        checked: Array.from({ length: LIMITS.checked + 1 }, () =>
          "c".repeat(LIMITS.checkedItem + 1),
        ),
      }),
      FACTS,
    );

    expect([report?.checked.length, report?.truncated]).toEqual([
      LIMITS.checked,
      false,
    ]);
  });

  test("returns nothing when the summary is empty", () => {
    expect(toReviewReport(draft({ summary: " \n " }), FACTS)).toBeUndefined();
  });

  test("writes the facts of the factory, not of the agent", () => {
    const report = toReviewReport(draft(), {
      headSha: "b".repeat(40),
      mode: "executing",
      executed: true,
      ranCommand: false,
      stopReason: null,
      ciFailed: true,
      aspects: ["acceptance", "impact"],
    });

    expect(report).toMatchObject({
      ciFailed: true,
      aspects: ["acceptance", "impact"],
      headSha: "b".repeat(40),
      mode: "executing",
      executed: true,
      ranPrCode: false,
    });
  });

  test.each([
    { ranCommand: true, answer: true, expected: true },
    { ranCommand: true, answer: false, expected: false },
    { ranCommand: true, answer: undefined, expected: false },
    { ranCommand: false, answer: true, expected: false },
    { ranCommand: false, answer: false, expected: false },
  ])(
    "says whether the code was run from both the record and the answer: %p",
    ({ ranCommand, answer, expected }) => {
      const report = toReviewReport(draft({ ranPrCode: answer }), {
        ...FACTS,
        mode: "executing",
        executed: true,
        ranCommand,
      });

      expect(report?.ranPrCode).toBe(expected);
    },
  );

  test.each([
    ["did not begin to run the code", { executed: false }],
    ["was stopped midway", { executed: true, stopReason: "Closed." }],
  ])("does not say whether a review that %s ran the code", (_case, facts) => {
    const report = toReviewReport(draft({ ranPrCode: true }), {
      ...FACTS,
      mode: "executing",
      ranCommand: true,
      ...facts,
    });

    expect(report?.ranPrCode).toBeNull();
  });

  test("marks the report stopped when the code was not run, with the reason in one line", () => {
    const report = toReviewReport(draft(), {
      ...FACTS,
      mode: "executing",
      stopReason: "Runs a\ninstall script.",
    });

    expect(report).toMatchObject({
      outcome: "stopped",
      stopReason: "Runs a install script.",
    });
  });

  test.each([
    ["zero", 0],
    ["negative", -3],
    ["a fraction", 1.5],
    ["missing", undefined],
    ["null", null],
  ])(
    "turns a line that is %s into a finding of the whole file",
    (_name, line) => {
      const report = toReviewReport(
        draft({ findings: [{ ...finding(), line }] }),
        FACTS,
      );

      expect(report?.findings[0]?.line).toBeNull();
    },
  );

  test.each([
    ["null", null],
    ["missing", undefined],
    ["empty", ""],
    ["blank", "  \n "],
  ])(
    "turns a path that is %s into a finding for the whole pull request",
    (_name, path) => {
      const report = toReviewReport(
        draft({ findings: [{ ...finding(), path }] }),
        FACTS,
      );

      expect(report?.findings[0]?.path).toBeNull();
    },
  );

  test("clears the line of a finding for the whole pull request", () => {
    const report = toReviewReport(
      draft({ findings: [{ ...finding(), path: null, line: 12 }] }),
      FACTS,
    );

    expect(report?.findings[0]?.line).toBeNull();
  });

  test("keeps the line of a finding that has a path", () => {
    const report = toReviewReport(
      draft({ findings: [{ ...finding(), path: "src/a.ts", line: 3 }] }),
      FACTS,
    );

    expect(report?.findings[0]).toMatchObject({ path: "src/a.ts", line: 3 });
  });

  test("keeps a finding for the whole pull request that has a body", () => {
    const report = toReviewReport(
      draft({ findings: [finding({ path: null, line: null })] }),
      FACTS,
    );

    expect(report?.findings).toEqual([finding({ path: null, line: null })]);
  });

  test("drops a finding without a title and a body", () => {
    const report = toReviewReport(
      draft({ findings: [finding({ title: "", body: "  " }), finding()] }),
      FACTS,
    );

    expect(report?.findings).toEqual([finding()]);
  });

  test("keeps a finding that has only a body", () => {
    const report = toReviewReport(
      draft({ findings: [finding({ title: "" })] }),
      FACTS,
    );

    expect(report?.findings).toHaveLength(1);
  });

  test("cuts a summary that is too long and tells it", () => {
    const report = toReviewReport(
      draft({ summary: "x".repeat(LIMITS.summary + 1) }),
      FACTS,
    );

    expect(report).toMatchObject({
      summary: "x".repeat(LIMITS.summary),
      truncated: true,
    });
  });

  test("drops the findings over the count limit and tells it", () => {
    const findings = Array.from({ length: LIMITS.findings + 1 }, (_, index) =>
      finding({ title: `Finding ${index}` }),
    );

    const report = toReviewReport(draft({ findings }), FACTS);

    expect(report).toMatchObject({
      findings: { length: LIMITS.findings },
      truncated: true,
    });
  });

  test("drops the findings that do not fit the total, from the back", () => {
    const big = "y".repeat(LIMITS.findingBody);
    const findings = Array.from({ length: LIMITS.findings }, (_, index) =>
      finding({ title: `Finding ${index}`, body: big }),
    );

    const report = toReviewReport(draft({ findings }), FACTS);

    expect(report?.findings.map((kept) => kept.title)).toEqual(
      findings.slice(0, 9).map((kept) => kept.title),
    );
  });

  test("orders the findings from must to q and keeps the written order within a label", () => {
    const findings = [
      finding({ label: "q", title: "Q1" }),
      finding({ label: "nits", title: "N1" }),
      finding({ label: "must", title: "M1" }),
      finding({ label: "imo", title: "I1" }),
      finding({ label: "nits", title: "N2" }),
      finding({ label: "imo", title: "I2" }),
      finding({ label: "must", title: "M2" }),
    ];

    const report = toReviewReport(draft({ findings }), FACTS);

    expect(report?.findings.map((kept) => kept.title)).toEqual([
      "M1",
      "M2",
      "N1",
      "N2",
      "I1",
      "I2",
      "Q1",
    ]);
  });

  test("drops the weaker findings first when the count limit is exceeded", () => {
    const findings = [
      ...Array.from({ length: LIMITS.findings }, (_, index) =>
        finding({ label: "nits", title: `Nit ${index}` }),
      ),
      finding({ label: "must", title: "Must" }),
    ];

    const report = toReviewReport(draft({ findings }), FACTS);

    expect(report?.findings[0]?.title).toBe("Must");
  });

  test("keeps a must finding written last when the findings do not fit the total", () => {
    const big = "y".repeat(LIMITS.findingBody);
    const findings = [
      ...Array.from({ length: LIMITS.findings - 1 }, (_, index) =>
        finding({
          label: "nits",
          depth: null,
          aspect: null,
          title: `Nit ${index}`,
          body: big,
          checked: [],
        }),
      ),
      finding({ label: "must", title: "Must", body: big, checked: [] }),
    ];

    const report = toReviewReport(draft({ findings }), FACTS);

    expect(report?.findings[0]?.title).toBe("Must");
  });

  test("keeps the lines that are not unverified and drops the empty ones", () => {
    const report = toReviewReport(
      draft({ unverified: ["  ", "The tests were not run"] }),
      FACTS,
    );

    expect(report?.unverified).toEqual(["The tests were not run"]);
  });

  test("removes control characters from the text of the agent", () => {
    const report = toReviewReport(
      draft({ summary: "Looks\u001b[31m fine" }),
      FACTS,
    );

    expect(report?.summary).toBe("Looks[31m fine");
  });

  test("turns the escaped line breaks of a summary into real ones", () => {
    const report = toReviewReport(
      draft({ summary: String.raw`No blocker.\n\nOne finding.` }),
      FACTS,
    );

    expect(report?.summary).toBe("No blocker.\n\nOne finding.");
  });

  test("turns the escaped line breaks of a finding body into real ones", () => {
    const report = toReviewReport(
      draft({
        findings: [
          {
            label: "imo",
            depth: null,
            aspect: null,
            title: "Reads twice",
            body: String.raw`First.\n\nSecond.`,
            checked: [],
          },
        ],
      }),
      FACTS,
    );

    expect(report?.findings[0]?.body).toBe("First.\n\nSecond.");
  });
});

describe("toReviewReport, the aspect of a finding", () => {
  const aspectOf = (aspect: ReviewFinding["aspect"]) =>
    toReviewReport(draft({ findings: [finding({ aspect })] }), {
      ...FACTS,
      aspects: ["acceptance", "impact", "ui"],
    })?.findings[0]?.aspect;

  test("keeps an aspect that the review read for", () => {
    expect(aspectOf("ui")).toBe("ui");
  });

  test("drops an aspect that the review did not read for", () => {
    expect(aspectOf("security")).toBeNull();
  });

  test("has none when the review wrote none", () => {
    expect(aspectOf(null)).toBeNull();
  });
});

describe("toReviewReport, the depth of a finding", () => {
  const depthOf = (
    written: Partial<ReviewFinding>,
    facts: Partial<ReviewReportFacts> = {},
  ) =>
    toReviewReport(draft({ findings: [finding(written)] }), {
      ...FACTS,
      ...facts,
    })?.findings[0]?.depth;

  test.each(["traced", "guessed"] as const)("keeps %s of a must", (depth) => {
    expect(depthOf({ label: "must", depth })).toBe(depth);
  });

  test("has none for a finding that is not a must", () => {
    expect(depthOf({ label: "nits", depth: "traced" })).toBeNull();
  });

  test("has none when the review wrote none", () => {
    expect(depthOf({ label: "must" })).toBeNull();
  });

  test.each([
    ["ran a command", { executed: true, ranCommand: true }, "reproduced"],
    [
      "read a failed CI",
      { ciFailed: true, aspects: ["acceptance", "impact"] },
      "reproduced",
    ],
    ["only started to run", { executed: true }, "traced"],
    ["only read the code", {}, "traced"],
  ] as const)("reads reproduced of a review that %s", (_case, facts, depth) => {
    expect(depthOf({ label: "must", depth: "reproduced" }, facts)).toBe(depth);
  });
});

describe("findingMark", () => {
  test("writes the depth beside the label", () => {
    expect(findingMark({ label: "must", depth: "guessed" })).toBe("must(推測)");
  });

  test("writes only the label without a depth", () => {
    expect(findingMark({ label: "imo", depth: null })).toBe("imo");
  });
});

describe("isFindingDepth", () => {
  test.each(FINDING_DEPTHS)("accepts %s", (depth) => {
    expect(isFindingDepth(depth)).toBe(true);
  });

  test("rejects an unknown value", () => {
    expect(isFindingDepth("certain")).toBe(false);
  });
});

describe("toReviewReport, the verdicts on the previous findings", () => {
  const PREVIOUS = { reviewId: "review-1", shown: 3 };

  function verdictsOf(
    previous: ReviewReportDraft["previous"],
    facts: Partial<ReviewReportFacts> = { previous: PREVIOUS },
  ) {
    return toReviewReport(draft({ previous }), { ...FACTS, ...facts })
      ?.previous;
  }

  test("records no verdicts when the previous result was not shown", () => {
    expect(
      verdictsOf([{ index: 1, verdict: "fixed" }], { previous: null }),
    ).toBeNull();
  });

  test("records no verdicts when the facts say nothing of a previous result", () => {
    expect(verdictsOf([{ index: 1, verdict: "fixed" }], {})).toBeNull();
  });

  test("names the previous review that the agent was shown", () => {
    expect(verdictsOf([])?.reviewId).toBe("review-1");
  });

  test("records an empty list when the agent wrote no verdict", () => {
    expect(verdictsOf(undefined)?.verdicts).toEqual([]);
  });

  test("turns the number that the agent saw into a position from 0", () => {
    expect(
      verdictsOf([
        { index: 1, verdict: "fixed" },
        { index: 3, verdict: "decline_accepted" },
      ])?.verdicts,
    ).toEqual([
      { index: 0, verdict: "fixed" },
      { index: 2, verdict: "decline_accepted" },
    ]);
  });

  test.each([
    ["zero", 0],
    ["negative", -1],
    ["a fraction", 1.5],
    ["beyond the findings that were shown", 4],
  ])("drops a verdict whose number is %s", (_name, index) => {
    expect(
      verdictsOf([
        { index, verdict: "fixed" },
        { index: 2, verdict: "not_fixed" },
      ])?.verdicts,
    ).toEqual([{ index: 1, verdict: "not_fixed" }]);
  });

  test("drops both verdicts of a number that was written twice", () => {
    expect(
      verdictsOf([
        { index: 1, verdict: "fixed" },
        { index: 2, verdict: "answered" },
        { index: 1, verdict: "fixed" },
      ])?.verdicts,
    ).toEqual([{ index: 1, verdict: "answered" }]);
  });

  test("does not mark the report cut when a verdict is dropped", () => {
    expect(
      toReviewReport(draft({ previous: [{ index: 9, verdict: "fixed" }] }), {
        ...FACTS,
        previous: PREVIOUS,
      })?.truncated,
    ).toBe(false);
  });

  test("keeps at most as many verdicts as the limit of findings", () => {
    const many = Array.from({ length: LIMITS.findings + 5 }, (_, i) => ({
      index: i + 1,
      verdict: "fixed" as const,
    }));

    expect(
      verdictsOf(many, {
        previous: { reviewId: "review-1", shown: many.length },
      })?.verdicts,
    ).toHaveLength(LIMITS.findings);
  });

  test("keeps the position of a verdict when the findings of this report are sorted", () => {
    const report = toReviewReport(
      draft({
        findings: [
          finding({ label: "nits", title: "Nit" }),
          finding({ label: "must", title: "Must" }),
        ],
        previous: [{ index: 1, verdict: "not_fixed" }],
      }),
      { ...FACTS, previous: PREVIOUS },
    );

    expect(report?.previous?.verdicts).toEqual([
      { index: 0, verdict: "not_fixed" },
    ]);
  });
});

describe("FINDING_LABELS", () => {
  test("names the four labels of a finding, which the agent is asked to pick from", () => {
    expect([...FINDING_LABELS]).toEqual(["must", "nits", "imo", "q"]);
  });
});

describe("FINDING_VERDICTS", () => {
  test("names the six results of a previous finding", () => {
    expect([...FINDING_VERDICTS]).toEqual([
      "fixed",
      "not_fixed",
      "decline_accepted",
      "decline_rejected",
      "answered",
      "withdrawn",
    ]);
  });
});

describe("unstructuredReviewReport", () => {
  test("puts the first plain text into the summary", () => {
    expect(unstructuredReviewReport(["", "It reads well."], FACTS)).toEqual({
      outcome: "reviewed",
      stopReason: null,
      summary: "It reads well.",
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
      unstructured: true,
      truncated: false,
    });
  });

  test("records no verdicts, even when the previous result was shown", () => {
    const report = unstructuredReviewReport(["Text"], {
      ...FACTS,
      previous: { reviewId: "review-1", shown: 2 },
    });

    expect(report?.previous).toBeNull();
  });

  test("returns nothing for no text", () => {
    expect(
      unstructuredReviewReport([undefined, null, "  "], FACTS),
    ).toBeUndefined();
  });

  test("cuts a long text at the limit of the plain text", () => {
    const report = unstructuredReviewReport(
      ["x".repeat(LIMITS.unstructured + 1)],
      FACTS,
    );

    expect(report).toMatchObject({
      summary: "x".repeat(LIMITS.unstructured),
      truncated: true,
    });
  });

  test("keeps the reason that the code was not run", () => {
    const report = unstructuredReviewReport(["Text"], {
      ...FACTS,
      stopReason: "Not safe",
    });

    expect(report).toMatchObject({
      outcome: "stopped",
      stopReason: "Not safe",
    });
  });
});

describe("toReviewTriage", () => {
  test("keeps the answer", () => {
    expect(
      toReviewTriage({ safeToExecute: true, reason: "Only tests change." }),
    ).toEqual({ safeToExecute: true, reason: "Only tests change." });
  });

  test("puts the reason in one line within the limit", () => {
    const triage = toReviewTriage({
      safeToExecute: false,
      reason: `a\nb ${"x".repeat(LIMITS.stopReason)}`,
    });

    expect(triage.reason).toStartWith("a b ");
    expect(Array.from(triage.reason)).toHaveLength(LIMITS.stopReason);
  });
});

describe("unreadFilesOf", () => {
  const changes = { base: "b".repeat(40), files: ["a.ts", "b.ts", "c.ts"] };

  test("returns the changed files whose diff was not read, in their order", () => {
    expect(unreadFilesOf(changes, ["b.ts", "other.ts"])).toEqual([
      "a.ts",
      "c.ts",
    ]);
  });

  test("returns nothing when every changed file was read", () => {
    expect(unreadFilesOf(changes, ["c.ts", "a.ts", "b.ts"])).toEqual([]);
  });

  test("cannot count without the range of the changes", () => {
    expect(unreadFilesOf(null, ["a.ts"])).toBeNull();
  });
});

describe("readsVerdict", () => {
  const clean = {
    started: 1,
    audited: 1,
    reads: 4,
    matched: 4,
    outside: 0,
    unconfirmed: 0,
    unknown: 0,
  };

  test("says confined for a run that read only inside", () => {
    expect(readsVerdict(clean)).toBe("confined");
  });

  test("says outside when a call read outside", () => {
    expect(readsVerdict({ ...clean, outside: 1 })).toBe("outside");
  });

  test("says outside even when nothing was matched", () => {
    expect(readsVerdict({ ...clean, matched: 0, outside: 1 })).toBe("outside");
  });

  test("says unknown form when a line or a tool was not known", () => {
    expect(readsVerdict({ ...clean, unknown: 1 })).toBe("unknown_form");
  });

  test("says outside before unknown form", () => {
    expect(readsVerdict({ ...clean, outside: 1, unknown: 1 })).toBe("outside");
  });

  test("says unconfirmed when a call and a result could not be matched", () => {
    expect(readsVerdict({ ...clean, unconfirmed: 1 })).toBe("unconfirmed");
  });

  test("says unconfirmed when a launch did not report its audit", () => {
    expect(readsVerdict({ ...clean, audited: 0 })).toBe("unconfirmed");
  });

  test("says unconfirmed for a run that never launched the agent", () => {
    expect(readsVerdict({ ...clean, started: 0, audited: 0 })).toBe(
      "unconfirmed",
    );
  });

  test("says unconfirmed for a run that matched no call at all", () => {
    expect(readsVerdict({ ...clean, matched: 0 })).toBe("unconfirmed");
  });

  test("says confined for a run that read no file but matched calls", () => {
    expect(readsVerdict({ ...clean, reads: 0 })).toBe("confined");
  });
});

describe("unconfinedReads", () => {
  const outside = {
    started: 1,
    audited: 1,
    reads: 4,
    matched: 4,
    outside: 1,
    unconfirmed: 0,
    unknown: 0,
  };

  test("says why a read-only run cannot be said to have read only inside", () => {
    expect(unconfinedReads("read_only", outside)).toBe("outside");
  });

  test("says nothing for a read-only run that read only inside", () => {
    expect(unconfinedReads("read_only", { ...outside, outside: 0 })).toBeNull();
  });

  test("says nothing for a run that could run the code", () => {
    expect(unconfinedReads("executing", outside)).toBeNull();
  });
});

describe("isReviewTrigger", () => {
  test.each(["label", "relabel", "reply", "fix"])("accepts %s", (value) => {
    expect(isReviewTrigger(value)).toBe(true);
  });

  test("rejects an unknown trigger", () => {
    expect(isReviewTrigger("commit")).toBe(false);
  });
});

describe("isReviewMode", () => {
  test.each(["executing", "read_only"])("accepts %s", (value) => {
    expect(isReviewMode(value)).toBe(true);
  });

  test("rejects an unknown mode", () => {
    expect(isReviewMode("dry_run")).toBe(false);
  });
});

describe("replyStreak", () => {
  test("counts the replies from the newest", () => {
    expect(replyStreak(["reply", "reply", "label", "reply"])).toBe(2);
  });

  test("stops at a re-label", () => {
    expect(replyStreak(["reply", "relabel", "reply"])).toBe(1);
  });

  test("is zero when the newest review is not a reply", () => {
    expect(replyStreak(["label", "reply"])).toBe(0);
  });

  test("counts every review when all of them are replies", () => {
    expect(replyStreak(["reply", "reply"])).toBe(2);
  });

  test("does not count a re-review after a fix, and does not cut the streak", () => {
    expect(replyStreak(["reply", "fix", "reply", "label", "reply"])).toBe(2);
  });

  test("is zero when only re-reviews after a fix follow a label", () => {
    expect(replyStreak(["fix", "fix", "label", "reply"])).toBe(0);
  });

  test("is zero for no review", () => {
    expect(replyStreak([])).toBe(0);
  });
});

describe("rereviewsLeft", () => {
  test("is the limit before any re-review", () => {
    expect(rereviewsLeft(0, REREVIEW_LIMIT)).toBe(REREVIEW_LIMIT);
  });

  test("shrinks with each re-review", () => {
    expect(rereviewsLeft(2, REREVIEW_LIMIT)).toBe(REREVIEW_LIMIT - 2);
  });

  test("stops at zero", () => {
    expect(rereviewsLeft(REREVIEW_LIMIT + 2, REREVIEW_LIMIT)).toBe(0);
  });
});

describe("rereviewReadOnlyReason", () => {
  const VIEWER = { authorIsViewer: true };
  const OTHER = { authorIsViewer: false };

  test("lets the code run when the viewer wrote every reply", () => {
    expect(rereviewReadOnlyReason(null, "reply", [VIEWER, VIEWER])).toBeNull();
  });

  test("reads only when someone else wrote a reply", () => {
    expect(rereviewReadOnlyReason(null, "reply", [VIEWER, OTHER])).toBe(
      "others_reply",
    );
  });

  test("keeps the reason that was there before the replies", () => {
    expect(rereviewReadOnlyReason("head_moved", "reply", [OTHER])).toBe(
      "head_moved",
    );
  });

  test("does not look at replies for a re-review by the label", () => {
    expect(rereviewReadOnlyReason(null, "relabel", [OTHER])).toBeNull();
  });

  test("does not look at replies for the first review", () => {
    expect(rereviewReadOnlyReason(null, "label", [OTHER])).toBeNull();
  });
});

describe("readOnlyReasonWith", () => {
  test.each([
    ["a codex model", "gpt-6-luna", "model_only_reads"],
    ["a claude model", "opus", null],
    ["no model", null, null],
  ] as const)("answers for %s", (_, model, reason) => {
    expect(readOnlyReasonWith(model, null)).toBe(reason);
  });

  test.each(["fork", "other_author"] as const)(
    "keeps a reason that another model does not remove: %s",
    (reason) => {
      expect(readOnlyReasonWith("gpt-6-luna", reason)).toBe(reason);
    },
  );

  test.each(["head_moved", "label_read_late", "others_reply"] as const)(
    "does not tell to put the label again when the model cannot run code: %s",
    (reason) => {
      expect(readOnlyReasonWith("gpt-6-luna", reason)).toBe("model_only_reads");
    },
  );

  test("keeps the reason of the pull request for a claude model", () => {
    expect(readOnlyReasonWith("opus", "head_moved")).toBe("head_moved");
  });
});

describe("reviewModeOf", () => {
  test("lets the code run without a reason to only read", () => {
    expect(reviewModeOf(null)).toBe("executing");
  });

  test.each(READ_ONLY_REASONS)("reads only for %s", (reason) => {
    expect(reviewModeOf(reason)).toBe("read_only");
  });
});

describe("completedFindingCount", () => {
  const FINDING: ReviewFinding = {
    path: "src/a.ts",
    line: 1,
    label: "imo",
    depth: null,
    aspect: null,
    title: "One",
    body: "Body.",
    checked: [],
  };
  const COMPLETED: ReviewReport = {
    outcome: "reviewed",
    stopReason: null,
    summary: "Done.",
    findings: [FINDING, FINDING],
    unverified: [],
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
  };

  test("counts the findings of a completed, structured report that kept everything", () => {
    expect(completedFindingCount(COMPLETED)).toBe(2);
  });

  test("counts no finding for such a report that has none", () => {
    expect(completedFindingCount({ ...COMPLETED, findings: [] })).toBe(0);
  });

  test("does not count the findings of a report that stopped before running the code", () => {
    expect(
      completedFindingCount({
        ...COMPLETED,
        outcome: "stopped",
        stopReason: "Unsafe to run.",
      }),
    ).toBeNull();
  });

  test("does not count the findings of a report that has no structure", () => {
    expect(
      completedFindingCount({ ...COMPLETED, unstructured: true, findings: [] }),
    ).toBeNull();
  });

  test("does not count the findings of a report that left something out", () => {
    expect(completedFindingCount({ ...COMPLETED, truncated: true })).toBeNull();
  });
});

describe("hasNoFindings", () => {
  const CLEAN: ReviewReport = {
    outcome: "reviewed",
    stopReason: null,
    summary: "Done.",
    findings: [],
    unverified: [],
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
  };

  test("accepts a completed, structured report that found nothing", () => {
    expect(hasNoFindings(CLEAN)).toBe(true);
  });

  test("accepts a report that names something it could not check", () => {
    expect(hasNoFindings({ ...CLEAN, unverified: ["The build."] })).toBe(true);
  });

  test("rejects a report that has a finding", () => {
    expect(
      hasNoFindings({
        ...CLEAN,
        findings: [
          {
            path: null,
            line: null,
            label: "q",
            depth: null,
            aspect: null,
            title: "One",
            body: "Body.",
            checked: [],
          },
        ],
      }),
    ).toBe(false);
  });

  test("rejects a report that left something out", () => {
    expect(hasNoFindings({ ...CLEAN, truncated: true })).toBe(false);
  });

  test("rejects a report that has no structure", () => {
    expect(hasNoFindings({ ...CLEAN, unstructured: true })).toBe(false);
  });

  test("rejects a report that stopped before running the code", () => {
    expect(
      hasNoFindings({ ...CLEAN, outcome: "stopped", stopReason: "Unsafe." }),
    ).toBe(false);
  });
});

describe("hasNoFindingsAndNoUnverified", () => {
  const CLEAN: ReviewReport = {
    outcome: "reviewed",
    stopReason: null,
    summary: "Done.",
    findings: [],
    unverified: [],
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
  };

  test("accepts a completed, structured report that kept everything and found nothing", () => {
    expect(hasNoFindingsAndNoUnverified(CLEAN)).toBe(true);
  });

  test("rejects a report that has a finding", () => {
    expect(
      hasNoFindingsAndNoUnverified({
        ...CLEAN,
        findings: [
          {
            path: null,
            line: null,
            label: "q",
            depth: null,
            aspect: null,
            title: "One",
            body: "Body.",
            checked: [],
          },
        ],
      }),
    ).toBe(false);
  });

  test("rejects a report that names something it could not check", () => {
    expect(
      hasNoFindingsAndNoUnverified({ ...CLEAN, unverified: ["The build."] }),
    ).toBe(false);
  });

  test("rejects a report that left something out", () => {
    expect(hasNoFindingsAndNoUnverified({ ...CLEAN, truncated: true })).toBe(
      false,
    );
  });

  test("rejects a report that has no structure", () => {
    expect(hasNoFindingsAndNoUnverified({ ...CLEAN, unstructured: true })).toBe(
      false,
    );
  });

  test("rejects a report that stopped before running the code", () => {
    expect(
      hasNoFindingsAndNoUnverified({
        ...CLEAN,
        outcome: "stopped",
        stopReason: "Unsafe.",
      }),
    ).toBe(false);
  });
});

describe("FINDING_FIX_LIMIT", () => {
  test("is three rounds for a pull request", () => {
    expect(FINDING_FIX_LIMIT).toBe(3);
  });
});

describe("findingFixRounds", () => {
  const HANDED = { handedOff: true } as const;
  const NOT_HANDED = { handedOff: false } as const;

  test("counts the reviews that handed off their findings", () => {
    expect(
      findingFixRounds([
        { trigger: "reply", ...HANDED },
        { trigger: "reply", ...NOT_HANDED },
        { trigger: "label", ...HANDED },
      ]),
    ).toBe(2);
  });

  test("starts again at the newest review that a person asked for by the label", () => {
    expect(
      findingFixRounds([
        { trigger: "reply", ...HANDED },
        { trigger: "label", ...HANDED },
        { trigger: "reply", ...HANDED },
      ]),
    ).toBe(2);
  });

  test("starts again at a review that a person asked for by labeling again", () => {
    expect(
      findingFixRounds([
        { trigger: "relabel", ...HANDED },
        { trigger: "reply", ...HANDED },
      ]),
    ).toBe(1);
  });

  test("counts the review of the label itself", () => {
    expect(findingFixRounds([{ trigger: "label", ...HANDED }])).toBe(1);
  });

  test("counts the re-reviews after a fix as rounds of the same count", () => {
    expect(
      findingFixRounds([
        { trigger: "fix", ...HANDED },
        { trigger: "fix", ...HANDED },
        { trigger: "label", ...HANDED },
      ]),
    ).toBe(3);
  });

  test("starts again at a label even after re-reviews after a fix", () => {
    expect(
      findingFixRounds([
        { trigger: "fix", ...NOT_HANDED },
        { trigger: "relabel", ...NOT_HANDED },
        { trigger: "fix", ...HANDED },
        { trigger: "label", ...HANDED },
      ]),
    ).toBe(0);
  });

  test("is zero without reviews", () => {
    expect(findingFixRounds([])).toBe(0);
  });

  test("is zero when no review handed off", () => {
    expect(
      findingFixRounds([
        { trigger: "reply", ...NOT_HANDED },
        { trigger: "label", ...NOT_HANDED },
      ]),
    ).toBe(0);
  });
});

describe("findingFixRoundsBefore", () => {
  const HANDED = { handedOff: true } as const;
  const NOT_HANDED = { handedOff: false } as const;

  test("counts the reviews before the review itself", () => {
    expect(
      findingFixRoundsBefore([
        { trigger: "fix", ...NOT_HANDED },
        { trigger: "fix", ...HANDED },
        { trigger: "label", ...HANDED },
      ]),
    ).toBe(2);
  });

  test.each(["label", "relabel"] as const)(
    "is zero for a review that a person asked for by the %s",
    (trigger) => {
      expect(
        findingFixRoundsBefore([
          { trigger, ...NOT_HANDED },
          { trigger: "fix", ...HANDED },
          { trigger: "label", ...HANDED },
        ]),
      ).toBe(0);
    },
  );

  test("does not count the review itself", () => {
    expect(findingFixRoundsBefore([{ trigger: "reply", ...HANDED }])).toBe(0);
  });

  test("is zero without a record of the review itself", () => {
    expect(findingFixRoundsBefore([])).toBe(0);
  });
});

describe("settledPreviousFindings", () => {
  const FINISHED: ReviewReport = {
    outcome: "reviewed",
    stopReason: null,
    summary: "Done.",
    findings: [],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: ["acceptance", "impact"],
    headSha: "a".repeat(40),
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    previous: {
      reviewId: "review-1",
      verdicts: [
        { index: 0, verdict: "fixed" },
        { index: 1, verdict: "not_fixed" },
        { index: 2, verdict: "decline_accepted" },
        { index: 3, verdict: "decline_rejected" },
        { index: 4, verdict: "answered" },
        { index: 5, verdict: "withdrawn" },
      ],
    },
    unstructured: false,
    truncated: false,
  };

  test("names the previous review that the verdicts are about", () => {
    expect(settledPreviousFindings(FINISHED)?.reviewId).toBe("review-1");
  });

  test("keeps the findings that are fixed, answered, withdrawn or accepted as declined", () => {
    expect(settledPreviousFindings(FINISHED)?.indexes).toEqual([0, 2, 4, 5]);
  });

  test("keeps no finding that is not fixed or declined without agreement", () => {
    expect(
      settledPreviousFindings({
        ...FINISHED,
        previous: {
          reviewId: "review-1",
          verdicts: [
            { index: 1, verdict: "not_fixed" },
            { index: 3, verdict: "decline_rejected" },
          ],
        },
      })?.indexes,
    ).toEqual([]);
  });

  test("settles nothing for a report that was not given the previous result", () => {
    expect(settledPreviousFindings({ ...FINISHED, previous: null })).toBeNull();
  });

  test("settles nothing for a report that stopped before running the code", () => {
    expect(
      settledPreviousFindings({
        ...FINISHED,
        outcome: "stopped",
        stopReason: "Unsafe to run.",
      }),
    ).toBeNull();
  });

  test("settles nothing for a report that has no structure", () => {
    expect(
      settledPreviousFindings({ ...FINISHED, unstructured: true }),
    ).toBeNull();
  });
});

describe("isFindingLabel", () => {
  test.each(["must", "nits", "imo", "q"])("accepts %s", (value) => {
    expect(isFindingLabel(value)).toBe(true);
  });

  test("refuses another word", () => {
    expect(isFindingLabel("blocker")).toBe(false);
  });
});
