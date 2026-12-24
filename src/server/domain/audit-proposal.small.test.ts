import { describe, expect, test } from "bun:test";

import {
  AUDIT_FIXED_PROPOSALS_PROMPT_MAX,
  AUDIT_PROPOSAL_TREATMENTS,
  AUDIT_PROPOSALS_PROMPT_MAX,
  type AuditProposalLink,
  type AuditSightingRow,
  compareProposals,
  hasRecurred,
  isAuditProposalTreatment,
  isFixedProposal,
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
    treatment: "open",
    count: 1,
    lastSeenAt: T1,
    createdAt: T1,
    fixed: false,
    ...overrides,
  };
}

function row(overrides: Partial<AuditSightingRow> = {}): AuditSightingRow {
  return {
    proposalNumber: 1,
    title: "Show the diff to the review",
    stage: "レビュー",
    treatment: "open",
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

describe("the treatments of a proposal", () => {
  test("names the treatments", () => {
    expect(AUDIT_PROPOSAL_TREATMENTS).toEqual([
      "open",
      "accepted",
      "dismissed",
    ]);
  });

  test.each(AUDIT_PROPOSAL_TREATMENTS)("accepts %s", (treatment) => {
    expect(isAuditProposalTreatment(treatment)).toBe(true);
  });

  test("refuses a word that is not a treatment", () => {
    expect(isAuditProposalTreatment("done")).toBe(false);
  });
});

describe("compareProposals", () => {
  test("puts the proposal with more audits first", () => {
    expect(
      [known({ number: 1, count: 1 }), known({ number: 2, count: 3 })]
        .sort(compareProposals)
        .map((proposal) => proposal.number),
    ).toEqual([2, 1]);
  });

  test("puts an accepted proposal before one that was seen more often", () => {
    expect(
      [
        known({ number: 1, count: 9 }),
        known({ number: 2, count: 1, treatment: "accepted" }),
      ]
        .sort(compareProposals)
        .map((proposal) => proposal.number),
    ).toEqual([2, 1]);
  });

  test("puts the accepted proposal seen more often first among accepted ones", () => {
    expect(
      [
        known({ number: 1, count: 1, treatment: "accepted" }),
        known({ number: 2, count: 3, treatment: "accepted" }),
      ]
        .sort(compareProposals)
        .map((proposal) => proposal.number),
    ).toEqual([2, 1]);
  });

  test("puts the newer proposal first when the counts are equal", () => {
    expect(
      [
        known({ number: 1, lastSeenAt: T1 }),
        known({ number: 2, lastSeenAt: T3 }),
      ]
        .sort(compareProposals)
        .map((proposal) => proposal.number),
    ).toEqual([2, 1]);
  });

  test("uses the time of creation for a proposal that was never seen", () => {
    expect(
      [
        known({ number: 1, lastSeenAt: T2 }),
        known({ number: 2, lastSeenAt: null, createdAt: T3 }),
      ]
        .sort(compareProposals)
        .map((proposal) => proposal.number),
    ).toEqual([2, 1]);
  });

  test("puts the smaller number first when everything else is equal", () => {
    expect(
      [known({ number: 5 }), known({ number: 4 })]
        .sort(compareProposals)
        .map((proposal) => proposal.number),
    ).toEqual([4, 5]);
  });
});

describe("isFixedProposal", () => {
  const link = (
    status: "done" | "running",
    lastSeenAt: Date | null,
  ): AuditProposalLink => ({
    proposalNumber: 1,
    workItem: {
      id: "fix-1",
      number: 20,
      status,
      finishedAt: status === "done" ? T2 : null,
    },
    lastSeenAt,
  });

  test.each([
    ["done and not seen since", link("done", T1), true],
    ["done and seen again", link("done", T3), false],
    ["still running", link("running", T1), false],
    ["not linked to an item", undefined, false],
  ])(
    "tells whether a proposal is fixed when it is %s",
    (_case, given, fixed) => {
      expect(isFixedProposal(given)).toBe(fixed);
    },
  );
});

describe("selectProposalsForPrompt", () => {
  test("limits the proposals to 15", () => {
    expect(AUDIT_PROPOSALS_PROMPT_MAX).toBe(15);
  });

  test("leaves out the proposals that were dismissed", () => {
    expect(
      selectProposalsForPrompt([
        known({ number: 1, treatment: "dismissed" }),
        known({ number: 2, treatment: "accepted" }),
        known({ number: 3, treatment: "open" }),
      ]).shown.map((proposal) => proposal.number),
    ).toEqual([2, 3]);
  });

  test("keeps the first 15 in the order of the count", () => {
    const proposals = Array.from({ length: 35 }, (_, index) =>
      known({ number: index + 1, count: index + 1 }),
    );

    expect(selectProposalsForPrompt(proposals).shown[0]?.number).toBe(35);
  });

  test("keeps the fixed proposals out of the 15, the latest first", () => {
    const selected = selectProposalsForPrompt([
      known({ number: 1, fixed: true, lastSeenAt: T1 }),
      known({ number: 2 }),
      known({ number: 3, fixed: true, lastSeenAt: T3 }),
      known({ number: 4, fixed: true, treatment: "dismissed" }),
      known({ number: 5, fixed: true, lastSeenAt: T1 }),
    ]);

    expect([
      selected.shown.map(({ number }) => number),
      selected.fixed.map(({ number }) => number),
    ]).toEqual([[2], [3, 1, 5]]);
  });

  test("counts the fixed proposals over their own limit", () => {
    const proposals = Array.from({ length: 18 }, (_, index) =>
      known({ number: index + 1, fixed: true }),
    );

    expect(selectProposalsForPrompt(proposals)).toMatchObject({
      omitted: 0,
      fixedOmitted: 18 - AUDIT_FIXED_PROPOSALS_PROMPT_MAX,
    });
  });

  test("shows 15 of 35", () => {
    const proposals = Array.from({ length: 35 }, (_, index) =>
      known({ number: index + 1 }),
    );

    expect(selectProposalsForPrompt(proposals).shown).toHaveLength(15);
  });

  test("counts the proposals it left out", () => {
    const proposals = Array.from({ length: 35 }, (_, index) =>
      known({ number: index + 1 }),
    );

    expect(selectProposalsForPrompt(proposals).omitted).toBe(20);
  });

  test("does not count a dismissed proposal as left out", () => {
    expect(
      selectProposalsForPrompt([known({ treatment: "dismissed" })]).omitted,
    ).toBe(0);
  });

  test("does not change the list it was given", () => {
    const proposals = [
      known({ number: 1, count: 1 }),
      known({ number: 2, count: 2 }),
    ];

    selectProposalsForPrompt(proposals);

    expect(proposals.map((proposal) => proposal.number)).toEqual([1, 2]);
  });
});

describe("summarizeAuditProposals", () => {
  test("passes the counts of the audits through", () => {
    const audits = { total: 4, clean: 1, found: 2, unreadable: 0 };

    expect(
      summarizeAuditProposals({ links: [], audits, rows: [] }).audits,
    ).toEqual(audits);
  });

  test("lists nothing when no proposal was seen", () => {
    expect(
      summarizeAuditProposals({ links: [], audits: NO_AUDITS, rows: [] })
        .proposals,
    ).toEqual([]);
  });

  test("counts the audits that raised a proposal", () => {
    expect(
      summarizeAuditProposals({
        links: [],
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
        links: [],
        audits: NO_AUDITS,
        rows: [row({ workItemId: "a" }), row({ workItemId: "a" })],
      }).proposals[0]?.count,
    ).toBe(1);
  });

  test("keeps one line of evidence for an audit", () => {
    expect(
      summarizeAuditProposals({
        links: [],
        audits: NO_AUDITS,
        rows: [row({ workItemId: "a" }), row({ workItemId: "a" })],
      }).proposals[0]?.evidence,
    ).toHaveLength(1);
  });

  test("keeps the heavier finding of an audit as its evidence", () => {
    expect(
      summarizeAuditProposals({
        links: [],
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
        links: [],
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
        links: [],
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
        links: [],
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
        links: [],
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
        links: [],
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
        links: [],
        audits: NO_AUDITS,
        rows: [row({ pullRequest: null })],
      }).proposals[0]?.evidence[0]?.pullRequest,
    ).toBeNull();
  });

  test("lists the proposal with more audits first", () => {
    expect(
      summarizeAuditProposals({
        links: [],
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
        links: [],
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
        links: [],
        audits: NO_AUDITS,
        rows: [
          row({ proposalNumber: 2, workItemId: "a" }),
          row({ proposalNumber: 1, workItemId: "b" }),
        ],
      }).proposals.map((proposal) => proposal.number),
    ).toEqual([1, 2]);
  });

  test("keeps the title, the stage and the treatment of the proposal", () => {
    expect(
      summarizeAuditProposals({
        links: [],
        audits: NO_AUDITS,
        rows: [row({ treatment: "accepted", stage: "設計" })],
      }).proposals.map((proposal) => [
        proposal.title,
        proposal.stage,
        proposal.treatment,
      ]),
    ).toEqual([["Show the diff to the review", "設計", "accepted"]]);
  });

  test("gives a proposal the work item that was linked to it", () => {
    const workItem = {
      id: "w1",
      number: 90,
      status: "todo",
      finishedAt: null,
    } as const;

    expect(
      summarizeAuditProposals({
        links: [{ proposalNumber: 1, workItem, lastSeenAt: T1 }],
        audits: NO_AUDITS,
        rows: [row({ proposalNumber: 1 })],
      }).proposals[0]?.workItem,
    ).toEqual(workItem);
  });

  test("gives a proposal no work item when nothing was linked to it", () => {
    expect(
      summarizeAuditProposals({
        links: [
          {
            proposalNumber: 2,
            workItem: {
              id: "w1",
              number: 90,
              status: "todo",
              finishedAt: null,
            },
            lastSeenAt: T1,
          },
        ],
        audits: NO_AUDITS,
        rows: [row({ proposalNumber: 1 })],
      }).proposals[0]?.workItem,
    ).toBeNull();
  });
});

describe("hasRecurred", () => {
  const done = {
    id: "w1",
    number: 90,
    status: "done",
    finishedAt: T2,
  } as const;

  test("is true when the proposal was seen after the linked item was done", () => {
    expect(hasRecurred(done, T3)).toBe(true);
  });

  test("is false when the proposal was last seen before the item was done", () => {
    expect(hasRecurred(done, T1)).toBe(false);
  });

  test("is false when the proposal was last seen at the moment the item was done", () => {
    expect(hasRecurred(done, T2)).toBe(false);
  });

  test("is false for an item that is still in progress, whatever the dates", () => {
    expect(
      hasRecurred({ ...done, status: "running", finishedAt: null }, T3),
    ).toBe(false);
  });

  test("is false for an item that is done but has no finish time", () => {
    expect(hasRecurred({ ...done, finishedAt: null }, T3)).toBe(false);
  });

  test("is false for a proposal that has no linked item", () => {
    expect(hasRecurred(null, T3)).toBe(false);
  });

  test("is false for a proposal that was never seen", () => {
    expect(hasRecurred(done, null)).toBe(false);
  });
});

describe("the recurrence of a summarized proposal", () => {
  const link = (status: "done" | "todo", lastSeenAt: Date | null = T3) => ({
    proposalNumber: 1,
    workItem: {
      id: "w1",
      number: 90,
      status,
      finishedAt: status === "done" ? T2 : null,
    },
    lastSeenAt,
  });

  test("marks a proposal that was seen again after its item was done", () => {
    expect(
      summarizeAuditProposals({
        links: [link("done")],
        audits: NO_AUDITS,
        rows: [row({ at: T3 })],
      }).proposals[0]?.recurred,
    ).toBe(true);
  });

  test("marks a proposal whose later sighting is outside the rows of the period", () => {
    expect(
      summarizeAuditProposals({
        links: [link("done", T3)],
        audits: NO_AUDITS,
        rows: [row({ at: T1 })],
      }).proposals[0]?.recurred,
    ).toBe(true);
  });

  test("does not mark a proposal whose sightings in the rows are later but whose last sighting is not", () => {
    expect(
      summarizeAuditProposals({
        links: [link("done", T1)],
        audits: NO_AUDITS,
        rows: [row({ at: T3 })],
      }).proposals[0]?.recurred,
    ).toBe(false);
  });

  test("does not mark a proposal whose item is still open", () => {
    expect(
      summarizeAuditProposals({
        links: [link("todo")],
        audits: NO_AUDITS,
        rows: [row({ at: T3 })],
      }).proposals[0]?.recurred,
    ).toBe(false);
  });

  test("does not mark a proposal that has no linked item", () => {
    expect(
      summarizeAuditProposals({
        links: [],
        audits: NO_AUDITS,
        rows: [row({ at: T3 })],
      }).proposals[0]?.recurred,
    ).toBe(false);
  });
});
