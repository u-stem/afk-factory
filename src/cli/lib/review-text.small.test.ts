import { describe, expect, test } from "bun:test";

import {
  detail,
  leftoverIssue,
  REQUEST_ANSWERS,
  run,
} from "@/cli/fakes.test-support";
import {
  DESIGN_TEXT,
  DETAIL_TEXT,
  PRE_PR_REVIEW_TEXT,
  REQUIREMENTS_TEXT,
  RUN_TEXT,
  withoutReviewText,
} from "@/cli/lib/review-text";
import { runRecord, workItemDetail } from "@/server/presentation/mcp-results";
import type {
  ChangeRequestStop,
  PullRequestWait,
  Run,
  WorkItemDetail,
} from "@/shared/api-types";
import { REFUTATION_SAMPLE } from "@/shared/design-refutation.test-support";

type Entry = NonNullable<Run["changeRequest"]>["entries"][number];

const REPORT: NonNullable<Run["reviewReport"]> = {
  outcome: "reviewed",
  stopReason: "MARK-stop",
  summary: "MARK-summary",
  findings: [
    {
      path: "src/a.ts",
      line: 1,
      label: "imo",
      depth: null,
      aspect: null,
      title: "MARK-title",
      body: "MARK-body",
      checked: [],
    },
  ],
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: "0123456789abcdef0123456789abcdef01234567",
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

const FINDING_ENTRY: Entry = {
  id: "e-1",
  kind: "review_finding",
  body: "MARK-entry-body",
  github: null,
  finding: {
    location: "src/a.ts:1",
    label: "imo",
    title: "MARK-heading",
    status: null,
  },
  reply: {
    kind: "decline",
    body: "MARK-entry-reply",
    repliedAt: "2026-12-04T00:50:00.000Z",
    post: null,
  },
};

const HUMAN_ENTRY: Entry = {
  id: "e-2",
  kind: "screen",
  body: "MARK-human-body",
  github: null,
  finding: null,
  reply: {
    kind: "answer",
    body: "MARK-human-reply",
    repliedAt: "2026-12-04T00:50:00.000Z",
    post: null,
  },
};

const PRE: Run["prePrReviews"][number] = {
  headSha: "a".repeat(40),
  outcome: "reviewed",
  reason: null,
  report: REPORT,
  costUsd: 0.5,
  activeMs: 1000,
  forcedReason: null,
  createdAt: "2026-12-04T09:10:00.000Z",
  fix: {
    outcome: "not_fixed",
    reason: null,
    fixedHeadSha: null,
    findings: [
      { status: "declined", reply: "MARK-pre-fix-reply" },
      { status: "unfixed", reply: null },
    ],
    costUsd: 0.2,
    activeMs: 500,
  },
};

const REQUIREMENTS: NonNullable<Run["requirements"]> = {
  summary: "MARK-requirements-summary",
  acceptanceCriteria: ["MARK-requirements-criterion"],
  constraints: ["MARK-requirements-constraint"],
  outOfScope: ["MARK-requirements-scope"],
  openQuestions: ["MARK-requirements-question"],
  digest: "f".repeat(64),
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: "2026-12-04T09:10:00.000Z",
  approvedAt: null,
  approvedEntry: null,
  redoable: false,
};

const DESIGN: NonNullable<Run["design"]> = {
  summary: "MARK-design-summary",
  approach: "MARK-design-approach",
  files: ["MARK-design-file"],
  openQuestions: ["MARK-design-question"],
  overview: {
    headline: "MARK-design-overview",
    reason: "MARK-design-overview",
    irreversible: ["MARK-design-overview"],
    change: { text: "MARK-design-overview", figure: null },
    cautions: ["MARK-design-overview"],
    rollback: "MARK-design-overview",
    questions: [],
    yourTurn: [{ at: "after_merge", text: "MARK-design-overview" }],
    notDoing: ["MARK-design-overview"],
    alternatives: [
      { option: "MARK-design-overview", reason: "MARK-design-overview" },
    ],
  },
  answers: [{ question: "MARK-design-asked", answer: "MARK-design-answer" }],
  mockup: { outcome: "not_needed", reason: "MARK-design-mockup" },
  mockupVersion: 0,
  mockupRedoable: false,
  details: {
    impact: "MARK-design-impact",
    sections: [{ kind: "data", text: "MARK-design-section" }],
  },
  decision: {
    irreversible: ["MARK-design-irreversible"],
    personSteps: [{ at: "after_merge", text: "MARK-design-step" }],
    notDoing: ["MARK-design-not-doing"],
    alternatives: [
      { option: "MARK-design-option", reason: "MARK-design-reason" },
    ],
  },
  digest: "d".repeat(64),
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: "2026-12-04T09:10:00.000Z",
  approvedAt: null,
  approvedEntry: null,
  redoable: false,
  split: null,
  refutation: REFUTATION_SAMPLE,
};

const REQUESTED_AT = "2026-12-04T00:45:00.000Z";

const FULL_RUN: Run = run({
  reviewReport: REPORT,
  findingFixes: [
    { index: 0, status: "declined", reply: "MARK-fix-reply" },
    { index: 1, status: "fixed" },
  ],
  prePrReviews: [PRE],
  requirements: REQUIREMENTS,
  design: DESIGN,
  mockupRevisions: [
    {
      number: 1,
      note: "Move the box.",
      entry: null,
      places: [
        { number: 4, label: "MARK-mockup-place", heading: "MARK-mockup-head" },
      ],
      result: { outcome: "declined", reason: "MARK-mockup-declined" },
      costUsd: 0.2,
      activeMs: 1000,
      requestedAt: REQUESTED_AT,
      finishedAt: REQUESTED_AT,
    },
  ],
  changeRequest: {
    entries: [FINDING_ENTRY, HUMAN_ENTRY],
    requestedAt: REQUESTED_AT,
    notice: null,
  },
});

const FULL_DETAIL: WorkItemDetail = detail({
  issueLeftover: leftoverIssue().issueLeftover,
  patternChosenBy: "factory",
  patternReason: "MARK-pattern-reason",
  overview: {
    before: "MARK-item-overview-before",
    after: "MARK-item-overview-after",
    changes: ["MARK-item-overview-change"],
    figure: null,
    cautions: ["MARK-item-overview-caution"],
    undecided: ["MARK-item-overview-undecided"],
    notDoing: ["MARK-item-overview-not-doing"],
  },
  changeRequest: {
    entries: [FINDING_ENTRY, HUMAN_ENTRY],
    requestedAt: REQUESTED_AT,
    willStart: true,
    wait: null,
    ...REQUEST_ANSWERS,
  },
});

function withheld(): { item: WorkItemDetail; runs: Run[] } {
  return withoutReviewText({ item: FULL_DETAIL, runs: [FULL_RUN] });
}

function runOf(value: { runs: Run[] }): Run {
  const [first] = value.runs;
  if (first === undefined) throw new Error("expected a run");
  return first;
}

describe("withoutReviewText", () => {
  test("takes the review report out", () => {
    expect(runOf(withheld()).reviewReport).toBeNull();
  });

  test("takes the report out of a review before the pull request and keeps the rest", () => {
    expect(
      runOf(withheld()).prePrReviews.map((review) => ({
        ...review,
        fix: null,
      })),
    ).toEqual([{ ...PRE, report: null, fix: null }]);
  });

  test("empties the reply of the fix of the findings and keeps the state of each finding", () => {
    expect(runOf(withheld()).prePrReviews[0]?.fix?.findings).toEqual([
      { status: "declined", reply: "" },
      { status: "unfixed", reply: null },
    ]);
  });

  test("leaves a review before the pull request without a fix without one", () => {
    const result = withoutReviewText({
      item: FULL_DETAIL,
      runs: [run({ prePrReviews: [{ ...PRE, fix: null }] })],
    });

    expect(runOf(result).prePrReviews[0]?.fix).toBeNull();
  });

  test("empties the text of the design and keeps its digest, cost and time", () => {
    expect({ ...runOf(withheld()).design, refutation: null }).toEqual({
      ...DESIGN,
      refutation: null,
      summary: "",
      approach: "",
      files: [],
      openQuestions: [],
      mockup: { outcome: "not_needed", reason: "" },
      mockupVersion: 0,
      mockupRedoable: false,
      details: null,
      decision: null,
      overview: null,
      answers: [],
    });
  });

  test("drops what a mockup assumes", () => {
    const mockup = {
      outcome: "drawn",
      reason: null,
      assumptions: ["MARK-assumption"],
    } as const;
    const result = withoutReviewText({
      item: FULL_DETAIL,
      runs: [run({ design: { ...DESIGN, mockup } })],
    });

    expect(runOf(result).design?.mockup).toEqual({
      ...mockup,
      assumptions: [],
    });
  });

  test("keeps the outcome of a mockup, which holds no text of the agent", () => {
    const mockup = { outcome: "failed", reason: "budget_cap" } as const;
    const result = withoutReviewText({
      item: FULL_DETAIL,
      runs: [run({ design: { ...DESIGN, mockup } })],
    });

    expect(runOf(result).design?.mockup).toEqual(mockup);
  });

  test("keeps the notes of the person about a mockup, and drops the words of the agent", () => {
    const revision = {
      number: 1,
      note: "Move the box.",
      entry: null,
      places: [{ number: 4, label: "MARK-place", heading: "MARK-heading" }],
      result: { outcome: "declined", reason: "MARK-declined" },
      costUsd: 0.2,
      activeMs: 1000,
      requestedAt: REQUESTED_AT,
      finishedAt: REQUESTED_AT,
    } as const;
    const unread = {
      ...revision,
      number: 2,
      places: null,
      result: { outcome: "failed", reason: "no_mockup" },
    } as const;
    const result = withoutReviewText({
      item: FULL_DETAIL,
      runs: [
        run({
          mockupRevisions: [
            { ...revision, places: [...revision.places] },
            unread,
          ],
        }),
      ],
    });

    expect(runOf(result).mockupRevisions).toEqual([
      {
        ...revision,
        places: [{ number: 4, label: "", heading: null }],
        result: { outcome: "declined", reason: "" },
      },
      unread,
    ]);
  });

  test("takes a run of an old server, which does not know the revisions, as one without them", () => {
    const old = run({ design: DESIGN });
    Reflect.deleteProperty(old, "mockupRevisions");

    expect(
      runOf(withoutReviewText({ item: FULL_DETAIL, runs: [old] }))
        .mockupRevisions,
    ).toEqual([]);
  });

  test("empties the text of the refutation of the design and keeps its words and counts", () => {
    const { objections } = REFUTATION_SAMPLE;

    expect(runOf(withheld()).design?.refutation).toEqual({
      ...REFUTATION_SAMPLE,
      objections: objections.map((objection, index) => ({
        ...objection,
        title: "",
        body: "",
        evidence: [],
        answer: { status: index === 0 ? "declined" : "fixed", reason: "" },
      })),
      dropped: [{ label: "imo", title: "", reason: "evidence_not_found" }],
    });
  });

  test("keeps an objection without an answer without one", () => {
    const result = withoutReviewText({
      item: FULL_DETAIL,
      runs: [
        run({
          design: {
            ...DESIGN,
            refutation: {
              ...REFUTATION_SAMPLE,
              objections: REFUTATION_SAMPLE.objections.map((objection) => ({
                ...objection,
                answer: null,
              })),
            },
          },
        }),
      ],
    });

    expect(
      runOf(result).design?.refutation?.objections.map(({ answer }) => answer),
    ).toEqual([null, null]);
  });

  test("takes a design of an old server, which does not know the refutation, as one without a record", () => {
    const old = { ...DESIGN };
    Reflect.deleteProperty(old, "refutation");

    const result = withoutReviewText({
      item: FULL_DETAIL,
      runs: [run({ design: old })],
    });

    expect(runOf(result).design?.refutation).toBeNull();
  });

  test("empties the text of the split of the design and keeps its numbers", () => {
    const result = withoutReviewText({
      item: FULL_DETAIL,
      runs: [
        run({
          design: {
            ...DESIGN,
            split: {
              children: [
                {
                  title: "MARK-child-title",
                  description: "MARK-child-description",
                  criteria: [1, 2],
                  order: 1,
                  dependsOn: [],
                },
              ],
              noSplitReason: "MARK-reason",
            },
          },
        }),
      ],
    });

    expect(runOf(result).design?.split).toEqual({
      children: [
        {
          title: "",
          description: "",
          criteria: [1, 2],
          order: 1,
          dependsOn: [],
        },
      ],
      noSplitReason: "",
    });
  });

  test("empties the text of the requirements and keeps their digest, cost and time", () => {
    expect(runOf(withheld()).requirements).toEqual({
      ...REQUIREMENTS,
      summary: "",
      acceptanceCriteria: [],
      constraints: [],
      outOfScope: [],
      openQuestions: [],
    });
  });

  test("leaves a run without requirements without them", () => {
    const result = withoutReviewText({
      item: FULL_DETAIL,
      runs: [run({ requirements: null })],
    });

    expect(runOf(result).requirements).toBeNull();
  });

  test("leaves a run without a design without one", () => {
    const result = withoutReviewText({
      item: FULL_DETAIL,
      runs: [run({ design: null })],
    });

    expect(runOf(result).design).toBeNull();
  });

  test("empties the reply of a finding fix and keeps its state", () => {
    expect(runOf(withheld()).findingFixes).toEqual([
      { index: 0, status: "declined", reply: "" },
      { index: 1, status: "fixed" },
    ]);
  });

  test("empties the body and the reply of a finding entry of a run", () => {
    const [entry] = runOf(withheld()).changeRequest?.entries ?? [];

    expect([entry?.body, entry?.reply?.body]).toEqual(["", ""]);
  });

  test("keeps the reply kind and the heading of a finding entry", () => {
    const [entry] = runOf(withheld()).changeRequest?.entries ?? [];

    expect([entry?.reply?.kind, entry?.finding?.title]).toEqual([
      "decline",
      "MARK-heading",
    ]);
  });

  test("empties the body of a finding entry of the item", () => {
    const [entry] = withheld().item.changeRequest?.entries ?? [];

    expect(entry?.body).toBe("");
  });

  test("keeps an entry that a person wrote and its reply", () => {
    const entries = runOf(withheld()).changeRequest?.entries ?? [];

    expect(entries[1]).toEqual(HUMAN_ENTRY);
  });

  test("keeps what the pull request and its change request wait for", () => {
    const stop: ChangeRequestStop = { cause: "finding_off", actor: "person" };
    const wait: PullRequestWait = { reason: "change_request_blocked", ...stop };
    const { changeRequest } = FULL_DETAIL;
    if (changeRequest === null) throw new Error("expected a change request");

    const { item } = withoutReviewText({
      item: {
        ...FULL_DETAIL,
        pullRequestWait: wait,
        changeRequest: { ...changeRequest, wait: stop },
      },
      runs: [],
    });

    expect([item.pullRequestWait, item.changeRequest?.wait]).toEqual([
      wait,
      stop,
    ]);
  });

  test("leaves a run without a change request without one", () => {
    const result = withoutReviewText({
      item: FULL_DETAIL,
      runs: [run({ changeRequest: null })],
    });

    expect(runOf(result).changeRequest).toBeNull();
  });

  test("empties the body of an entry of the finding kind that has no finding record", () => {
    const result = withoutReviewText({
      item: detail({
        changeRequest: {
          entries: [{ ...FINDING_ENTRY, finding: null }],
          requestedAt: REQUESTED_AT,
          willStart: true,
          wait: null,
          ...REQUEST_ANSWERS,
        },
      }),
      runs: [],
    });

    expect(result.item.changeRequest?.entries[0]?.body).toBe("");
  });

  test("keeps a finding entry that has no reply without one", () => {
    const result = withoutReviewText({
      item: detail({
        changeRequest: {
          entries: [{ ...FINDING_ENTRY, reply: null }],
          requestedAt: REQUESTED_AT,
          willStart: true,
          wait: null,
          ...REQUEST_ANSWERS,
        },
      }),
      runs: [],
    });

    expect(result.item.changeRequest?.entries[0]?.reply).toBeNull();
  });

  test("does not change the values it was given", () => {
    const before = structuredClone(FULL_RUN);

    withheld();

    expect(FULL_RUN).toEqual(before);
  });
});

describe("the classification of the fields against the MCP results", () => {
  const withheldRun = runOf(withheld());
  const withheldPre = withheldRun.prePrReviews[0];
  const withheldDesign = withheldRun.design;
  const withheldRequirements = withheldRun.requirements;

  const runFields = Object.entries(RUN_TEXT).map(([key, value]) => ({
    key,
    kind: value.kind,
  }));
  const detailFields = Object.entries(DETAIL_TEXT).map(([key, value]) => ({
    key,
    kind: value.kind,
  }));
  const preFields = Object.entries(PRE_PR_REVIEW_TEXT).map(([key, value]) => ({
    key,
    kind: value.kind,
  }));

  const requirementsFields = Object.entries(REQUIREMENTS_TEXT).map(
    ([key, value]) => ({ key, kind: value.kind }),
  );

  const designFields = Object.entries(DESIGN_TEXT).map(([key, value]) => ({
    key,
    kind: value.kind,
  }));

  test("classifies every field of requirements that the MCP result does not carry", () => {
    expect(
      Object.keys(REQUIREMENTS).filter(
        (key) =>
          !(key in REQUIREMENTS_TEXT) &&
          !(key in runRecord.shape.requirements.unwrap().shape),
      ),
    ).toEqual([]);
  });

  test("lists only fields that requirements still have", () => {
    expect(
      requirementsFields.filter(({ key }) => !(key in REQUIREMENTS)),
    ).toEqual([]);
  });

  test.each(requirementsFields)(
    "changes the field $key of requirements only when it is classified as withheld ($kind)",
    ({ key, kind }) => {
      const changed =
        JSON.stringify(Reflect.get(withheldRequirements ?? {}, key)) !==
        JSON.stringify(Reflect.get(REQUIREMENTS, key));

      expect(changed).toBe(kind === "withheld");
    },
  );

  test("classifies every field of a design that the MCP result does not carry", () => {
    expect(
      Object.keys(DESIGN).filter(
        (key) =>
          !(key in DESIGN_TEXT) &&
          !(key in runRecord.shape.design.unwrap().shape),
      ),
    ).toEqual([]);
  });

  test("lists only fields that a design still has", () => {
    expect(designFields.filter(({ key }) => !(key in DESIGN))).toEqual([]);
  });

  test.each(designFields)(
    "changes the field $key of a design only when it is classified as withheld ($kind)",
    ({ key, kind }) => {
      const changed =
        JSON.stringify(Reflect.get(withheldDesign ?? {}, key)) !==
        JSON.stringify(Reflect.get(DESIGN, key));

      expect(changed).toBe(kind === "withheld");
    },
  );

  test("classifies every field of a run that the MCP result does not carry", () => {
    expect(
      Object.keys(FULL_RUN).filter(
        (key) => !(key in RUN_TEXT) && !(key in runRecord.shape),
      ),
    ).toEqual([]);
  });

  test("classifies every field of an item that the MCP result does not carry", () => {
    expect(
      Object.keys(FULL_DETAIL).filter(
        (key) => !(key in DETAIL_TEXT) && !(key in workItemDetail.shape),
      ),
    ).toEqual([]);
  });

  test("does not classify a field that the MCP result carries", () => {
    expect([
      ...Object.keys(RUN_TEXT).filter((key) => key in runRecord.shape),
      ...Object.keys(DETAIL_TEXT).filter((key) => key in workItemDetail.shape),
    ]).toEqual([]);
  });

  test("lists only fields that a run still has", () => {
    expect(runFields.filter(({ key }) => !(key in FULL_RUN))).toEqual([]);
  });

  test("lists only fields that an item still has", () => {
    expect(detailFields.filter(({ key }) => !(key in FULL_DETAIL))).toEqual([]);
  });

  test("lists only fields that a review before the pull request still has", () => {
    expect(preFields.filter(({ key }) => !(key in PRE))).toEqual([]);
  });

  test.each(runFields)(
    "changes the field $key of a run only when it is classified as withheld ($kind)",
    ({ key, kind }) => {
      const changed =
        JSON.stringify(Reflect.get(withheldRun, key)) !==
        JSON.stringify(Reflect.get(FULL_RUN, key));

      expect(changed).toBe(kind === "withheld");
    },
  );

  test("empties the parts that the pull request left out and keeps who left them out", () => {
    expect(withheld().item.issueLeftover).toEqual({
      ...leftoverIssue().issueLeftover,
      omissions: {
        kind: "listed",
        parts: [
          { part: "", reason: "", decidedBy: "agent" },
          { part: "", reason: null, decidedBy: "human" },
        ],
      },
    });
  });

  test("keeps the parts that could not be read as unknown", () => {
    const issueLeftover = {
      ...leftoverIssue().issueLeftover,
      omissions: { kind: "unknown" as const },
    };

    const { item } = withoutReviewText({
      item: { ...FULL_DETAIL, issueLeftover },
      runs: [],
    });

    expect(item.issueLeftover).toEqual(issueLeftover);
  });

  test("blanks the reason that the factory gave for the pattern", () => {
    expect(withheld().item.patternReason).toBeNull();
  });

  test("keeps who chose the pattern", () => {
    expect(withheld().item.patternChosenBy).toBe("factory");
  });

  test.each(detailFields)(
    "changes the field $key of an item only when it is classified as withheld ($kind)",
    ({ key, kind }) => {
      const changed =
        JSON.stringify(Reflect.get(withheld().item, key)) !==
        JSON.stringify(Reflect.get(FULL_DETAIL, key));

      expect(changed).toBe(kind === "withheld");
    },
  );

  test.each(preFields)(
    "changes the field $key of a review before the pull request only when it is classified as withheld ($kind)",
    ({ key, kind }) => {
      const changed =
        JSON.stringify(Reflect.get(withheldPre ?? {}, key)) !==
        JSON.stringify(Reflect.get(PRE, key));

      expect(changed).toBe(kind === "withheld");
    },
  );
});
