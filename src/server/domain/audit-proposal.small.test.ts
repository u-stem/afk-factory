import { describe, expect, test } from "bun:test";

import {
  AUDIT_PROPOSALS_PROMPT_MAX,
  auditProposalDetail,
  type AuditProposalSource,
  type AuditSightingPlace,
  type AuditSightingRow,
  inReadingOrder,
  type KnownAuditProposal,
  selectProposalsForPrompt,
  summarizeAuditProposals,
} from "@/server/domain/audit-proposal";

const T1 = new Date("2026-12-01T00:00:00.000Z");
const T2 = new Date("2026-12-02T00:00:00.000Z");
const T3 = new Date("2026-12-03T00:00:00.000Z");

function known(
  overrides: Partial<KnownAuditProposal> = {},
): KnownAuditProposal {
  return {
    number: 1,
    title: "Show the diff to the review",
    stage: "レビュー",
    aspect: null,
    count: 1,
    lastSeenAt: T1,
    createdAt: T1,
    ...overrides,
  };
}

function source(
  number: number,
  overrides: Partial<AuditProposalSource> = {},
): AuditProposalSource {
  return {
    number,
    title: "Show the diff to the review",
    stage: "レビュー",
    treatment: "open",
    workItem: null,
    sightings: [],
    ...overrides,
  };
}

const place = (
  overrides: Partial<AuditSightingPlace> = {},
): AuditSightingPlace => ({
  workItemId: "audit-1",
  workItemNumber: 10,
  pullRequest: "acme/blog#7",
  startedAt: T1,
  findingIndex: 0,
  severity: "moderate",
  at: T1,
  ...overrides,
});

// 案から足したタスクが完了した後に始めた作業でも、挙がった案。
const DONE = {
  id: "w1",
  number: 90,
  status: "done",
  finishedAt: T2,
  deleted: false,
} as const;
const RECURRED: Partial<AuditProposalSource> = {
  treatment: "accepted",
  workItem: DONE,
  sightings: [place(), place({ workItemId: "audit-2", startedAt: T3 })],
};

function row(overrides: Partial<AuditSightingRow> = {}): AuditSightingRow {
  return {
    proposalNumber: 1,
    workItemId: "audit-1",
    workItemNumber: 10,
    pullRequest: "acme/blog#7",
    severity: "moderate",
    fixTarget: "ファクトリーの仕組み",
    at: T1,
    ...overrides,
  };
}

const NO_AUDITS = { total: 0, clean: 0, found: 0, unreadable: 0 };

describe("selectProposalsForPrompt", () => {
  const numbers = (...proposals: readonly KnownAuditProposal[]) =>
    selectProposalsForPrompt(proposals).shown.map(({ number }) => number);

  test.each<[string, KnownAuditProposal, KnownAuditProposal]>([
    [
      "with more audits",
      known({ number: 2, count: 3 }),
      known({ number: 1, count: 2, lastSeenAt: T3 }),
    ],
    [
      "seen later, when the counts are equal",
      known({ number: 2, lastSeenAt: T2 }),
      known({ number: 1, lastSeenAt: T1 }),
    ],
    [
      "created later, when neither was seen",
      known({ number: 2, lastSeenAt: null, createdAt: T2 }),
      known({ number: 1, lastSeenAt: null, createdAt: T1 }),
    ],
    [
      "with the smaller number, when all else is equal",
      known({ number: 1 }),
      known({ number: 2 }),
    ],
  ])("puts the proposal first that is the one %s", (_name, first, second) => {
    expect(numbers(second, first)).toEqual([first.number, second.number]);
  });

  test("counts the proposals that it left out", () => {
    const proposals = Array.from(
      { length: AUDIT_PROPOSALS_PROMPT_MAX + 2 },
      (_, index) => known({ number: index + 1 }),
    );

    const { shown, omitted } = selectProposalsForPrompt(proposals);

    expect([shown.length, omitted]).toEqual([AUDIT_PROPOSALS_PROMPT_MAX, 2]);
  });

  test("leaves out none when all of them fit", () => {
    expect(selectProposalsForPrompt([known()]).omitted).toBe(0);
  });
});

describe("summarizeAuditProposals", () => {
  test("passes the counts of the audits through", () => {
    const audits = { total: 4, clean: 1, found: 2, unreadable: 0 };

    expect(
      summarizeAuditProposals({ sources: [source(1)], audits, rows: [] })
        .audits,
    ).toEqual(audits);
  });

  test("lists nothing when no proposal was seen", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1)],
        audits: NO_AUDITS,
        rows: [],
      }).proposals,
    ).toEqual([]);
  });

  test("counts the audits that raised a proposal", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1), source(2)],
        audits: NO_AUDITS,
        rows: [
          row({ workItemId: "a", workItemNumber: 1 }),
          row({ workItemId: "b", workItemNumber: 2 }),
        ],
      }).proposals[0]?.count,
    ).toBe(2);
  });

  test("counts two findings of one audit as one", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1), source(2)],
        audits: NO_AUDITS,
        rows: [row({ workItemId: "a" }), row({ workItemId: "a" })],
      }).proposals[0]?.count,
    ).toBe(1);
  });

  test("keeps one line of evidence for an audit", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1), source(2)],
        audits: NO_AUDITS,
        rows: [row({ workItemId: "a" }), row({ workItemId: "a" })],
      }).proposals[0]?.evidence,
    ).toHaveLength(1);
  });

  test("keeps the heavier finding of an audit as its evidence", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1), source(2)],
        audits: NO_AUDITS,
        rows: [
          row({ workItemId: "a", severity: "minor", fixTarget: "両方" }),
          row({ workItemId: "a", severity: "critical" }),
        ],
      }).proposals[0]?.evidence[0],
    ).toEqual({
      workItemId: "a",
      workItemNumber: 10,
      pullRequest: "acme/blog#7",
      severity: "critical",
      fixTarget: "ファクトリーの仕組み",
      at: T1,
    });
  });

  test("keeps the first of two findings with the same weight", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1), source(2)],
        audits: NO_AUDITS,
        rows: [
          row({ workItemId: "a", severity: "minor", fixTarget: "両方" }),
          row({ workItemId: "a", severity: "minor" }),
        ],
      }).proposals[0]?.evidence[0]?.fixTarget,
    ).toBe("両方");
  });

  test("reports the heaviest weight among the audits", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1), source(2)],
        audits: NO_AUDITS,
        rows: [
          row({ workItemId: "a", severity: "minor" }),
          row({ workItemId: "b", severity: "critical" }),
          row({ workItemId: "c", severity: "moderate" }),
        ],
      }).proposals[0]?.severity,
    ).toBe("critical");
  });

  test("reports the first and the last time", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1), source(2)],
        audits: NO_AUDITS,
        rows: [
          row({ workItemId: "a", at: T2 }),
          row({ workItemId: "b", at: T3 }),
          row({ workItemId: "c", at: T1 }),
        ],
      }).proposals.map((proposal) => [proposal.firstAt, proposal.lastAt]),
    ).toEqual([[T1, T3]]);
  });

  test("lists the evidence from the newest", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1), source(2)],
        audits: NO_AUDITS,
        rows: [
          row({ workItemId: "a", workItemNumber: 1, at: T1 }),
          row({ workItemId: "b", workItemNumber: 2, at: T3 }),
          row({ workItemId: "c", workItemNumber: 3, at: T2 }),
        ],
      }).proposals[0]?.evidence.map((line) => line.workItemNumber),
    ).toEqual([2, 3, 1]);
  });

  test("lists the audit with the larger number first when the times are equal", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1), source(2)],
        audits: NO_AUDITS,
        rows: [
          row({ workItemId: "a", workItemNumber: 1 }),
          row({ workItemId: "b", workItemNumber: 2 }),
        ],
      }).proposals[0]?.evidence.map((line) => line.workItemNumber),
    ).toEqual([2, 1]);
  });

  test("keeps a pull request that is unknown as null", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1), source(2)],
        audits: NO_AUDITS,
        rows: [row({ pullRequest: null })],
      }).proposals[0]?.evidence[0]?.pullRequest,
    ).toBeNull();
  });

  test("lists the proposal with more audits first", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1), source(2)],
        audits: NO_AUDITS,
        rows: [
          row({ proposalNumber: 1, workItemId: "a" }),
          row({ proposalNumber: 2, workItemId: "a" }),
          row({ proposalNumber: 2, workItemId: "b" }),
        ],
      }).proposals.map((proposal) => proposal.number),
    ).toEqual([2, 1]);
  });

  test("lists the proposal seen last first when the counts are equal", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1), source(2)],
        audits: NO_AUDITS,
        rows: [
          row({ proposalNumber: 1, workItemId: "a", at: T1 }),
          row({ proposalNumber: 2, workItemId: "b", at: T3 }),
        ],
      }).proposals.map((proposal) => proposal.number),
    ).toEqual([2, 1]);
  });

  test("lists the smaller number first when the counts and the times are equal", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1), source(2)],
        audits: NO_AUDITS,
        rows: [
          row({ proposalNumber: 2, workItemId: "a" }),
          row({ proposalNumber: 1, workItemId: "b" }),
        ],
      }).proposals.map((proposal) => proposal.number),
    ).toEqual([1, 2]);
  });

  test("keeps the title and the stage of the proposal", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1, { title: "Run the checks", stage: "設計" })],
        audits: NO_AUDITS,
        rows: [row()],
      }).proposals.map((proposal) => [proposal.title, proposal.stage]),
    ).toEqual([["Run the checks", "設計"]]);
  });

  test("tells the state, the task and the audits after it from the facts outside the period too", () => {
    expect(
      summarizeAuditProposals({
        sources: [source(1, RECURRED)],
        audits: NO_AUDITS,
        rows: [row()],
      }).proposals[0],
    ).toEqual(
      expect.objectContaining({
        state: "linked",
        workItem: DONE,
        recurrences: 1,
      }),
    );
  });
});

describe("inReadingOrder", () => {
  test.each<[string, Partial<AuditSightingPlace>, Partial<AuditSightingPlace>]>(
    [
      ["the newer audit", { at: T2 }, { at: T1 }],
      [
        "the audit with the larger number at the same time",
        { workItemNumber: 11 },
        { workItemNumber: 10 },
      ],
      [
        "the heavier finding of one audit",
        { severity: "critical", findingIndex: 1 },
        { severity: "minor", findingIndex: 0 },
      ],
      [
        "the earlier finding of the same weight",
        { findingIndex: 0 },
        { findingIndex: 1 },
      ],
    ],
  )("puts %s first", (_case, first, second) => {
    expect(inReadingOrder([place(second), place(first)])).toEqual([
      place(first),
      place(second),
    ]);
  });
});

describe("auditProposalDetail", () => {
  const proposal = source(3);
  const text = { title: "The diff is missing", body: "Nobody read it." };

  test("answers nothing for a proposal without a finding", () => {
    expect(
      auditProposalDetail({ source: proposal, findings: [] }),
    ).toBeUndefined();
  });

  test("carries the facts of the proposal", () => {
    expect(
      auditProposalDetail({
        source: proposal,
        findings: [{ place: place(), text }],
      }),
    ).toMatchObject({
      number: 3,
      title: "Show the diff to the review",
      stage: "レビュー",
      state: "once",
      workItem: null,
      recurrences: 0,
    });
  });

  test("keeps the order of the findings and marks a text that was not read", () => {
    const { findingIndex: _index, startedAt: _startedAt, ...shown } = place();

    expect(
      auditProposalDetail({
        source: proposal,
        findings: [
          { place: place(), text },
          { place: place(), text: undefined },
        ],
      })?.findings,
    ).toEqual([
      { ...shown, text, afterFix: false },
      { ...shown, text: null, afterFix: false },
    ]);
  });

  test("counts two findings of one audit as one", () => {
    expect(
      auditProposalDetail({
        source: proposal,
        findings: [
          { place: place(), text },
          { place: place({ findingIndex: 1 }), text },
          { place: place({ workItemId: "audit-2" }), text },
        ],
      })?.count,
    ).toBe(2);
  });

  test.each([
    [["minor", "critical", "moderate"], "critical"],
    [["moderate", "minor"], "moderate"],
  ] as const)("takes the heaviest weight of %j", (severities, expected) => {
    expect(
      auditProposalDetail({
        source: proposal,
        findings: severities.map((severity) => ({
          place: place({ severity }),
          text,
        })),
      })?.severity,
    ).toBe(expected);
  });

  test("carries the linked item and the audits after it", () => {
    expect(
      auditProposalDetail({
        source: source(3, RECURRED),
        findings: [{ place: place(), text }],
      }),
    ).toEqual(
      expect.objectContaining({
        state: "linked",
        workItem: DONE,
        recurrences: 1,
      }),
    );
  });

  test("puts the findings of the work after the fix first", () => {
    expect(
      auditProposalDetail({
        source: source(3, RECURRED),
        findings: [
          { place: place({ workItemId: "late-audit-of-old-work" }), text },
          { place: place({ workItemId: "new-work", startedAt: T3 }), text },
        ],
      })?.findings.map(({ workItemId, afterFix }) => [workItemId, afterFix]),
    ).toEqual([
      ["new-work", true],
      ["late-audit-of-old-work", false],
    ]);
  });
});
