import { describe, expect, test } from "bun:test";

import {
  AUDIT_PROPOSAL_TREATMENTS,
  AUDIT_PROPOSALS_PROMPT_MAX,
  auditProposalDetail,
  type AuditProposalLink,
  type AuditProposalSource,
  type AuditSightingPlace,
  type AuditSightingRow,
  inReadingOrder,
  isAuditProposalTreatment,
  isEntrusted,
  type KnownAuditProposal,
  recurrencesOf,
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
        links: [{ proposalNumber: 1, workItem, seenAt: [T1] }],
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
            seenAt: [T1],
          },
        ],
        audits: NO_AUDITS,
        rows: [row({ proposalNumber: 1 })],
      }).proposals[0]?.workItem,
    ).toBeNull();
  });
});

describe("the audits that raised a proposal after its item was done", () => {
  const linkOf = (
    workItem: Partial<AuditProposalLink["workItem"]> = {},
    seenAt: readonly Date[] = [T1, T3],
  ): AuditProposalLink => ({
    proposalNumber: 1,
    workItem: {
      id: "w1",
      number: 90,
      status: "done",
      finishedAt: T2,
      ...workItem,
    },
    seenAt,
  });
  const running = linkOf({ status: "running", finishedAt: null });

  test.each([
    ["one audit came later", linkOf(), 1],
    ["two audits came later", linkOf({}, [T3, T3, T1]), 2],
    ["every audit came earlier", linkOf({}, [T1]), 0],
    ["an audit came at the moment it was done", linkOf({}, [T2]), 0],
    ["no audit raised it", linkOf({}, []), 0],
    ["the item is still in progress", running, 0],
    ["the item has no finish time", linkOf({ finishedAt: null }), 0],
    ["no item is linked", undefined, 0],
  ])("are counted when %s", (_case, link, expected) => {
    expect(recurrencesOf(link)).toBe(expected);
  });

  test.each([
    ["an item in progress", running, true],
    ["an item that is done", linkOf({}, [T1]), true],
    ["an item after which it came again", linkOf(), false],
    ["no item", undefined, false],
  ])(
    "decide whether the proposal is entrusted (%s)",
    (_case, link, expected) => {
      expect(isEntrusted(link)).toBe(expected);
    },
  );

  test("are counted outside the period of the summary too", () => {
    expect(
      summarizeAuditProposals({
        links: [linkOf()],
        audits: NO_AUDITS,
        rows: [row({ at: T1 })],
      }).proposals[0]?.recurrences,
    ).toBe(1);
  });
});

const place = (
  overrides: Partial<AuditSightingPlace> = {},
): AuditSightingPlace => ({
  workItemId: "audit-1",
  workItemNumber: 10,
  pullRequest: "acme/blog#7",
  findingIndex: 0,
  severity: "moderate",
  at: T1,
  ...overrides,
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
  const source: AuditProposalSource = {
    number: 3,
    title: "Show the diff to the review",
    stage: "レビュー",
    treatment: "accepted",
    sightings: [],
  };
  const text = { title: "The diff is missing", body: "Nobody read it." };

  test("answers nothing for a proposal without a finding", () => {
    expect(
      auditProposalDetail({ source, findings: [], link: undefined }),
    ).toBeUndefined();
  });

  test("carries the facts of the proposal", () => {
    expect(
      auditProposalDetail({
        source,
        findings: [{ place: place(), text }],
        link: undefined,
      }),
    ).toMatchObject({
      number: 3,
      title: "Show the diff to the review",
      stage: "レビュー",
      treatment: "accepted",
      workItem: null,
      recurrences: 0,
    });
  });

  test("keeps the order of the findings and marks a text that was not read", () => {
    const { findingIndex: _index, ...shown } = place();

    expect(
      auditProposalDetail({
        source,
        findings: [
          { place: place(), text },
          { place: place(), text: undefined },
        ],
        link: undefined,
      })?.findings,
    ).toEqual([
      { ...shown, text },
      { ...shown, text: null },
    ]);
  });

  test("counts two findings of one audit as one", () => {
    expect(
      auditProposalDetail({
        source,
        findings: [
          { place: place(), text },
          { place: place({ findingIndex: 1 }), text },
          { place: place({ workItemId: "audit-2" }), text },
        ],
        link: undefined,
      })?.count,
    ).toBe(2);
  });

  test.each([
    [["minor", "critical", "moderate"], "critical"],
    [["moderate", "minor"], "moderate"],
  ] as const)("takes the heaviest weight of %j", (severities, expected) => {
    expect(
      auditProposalDetail({
        source,
        findings: severities.map((severity) => ({
          place: place({ severity }),
          text,
        })),
        link: undefined,
      })?.severity,
    ).toBe(expected);
  });

  test("carries the linked item and the audits after it", () => {
    const workItem = {
      id: "w1",
      number: 90,
      status: "done",
      finishedAt: T2,
    } as const;

    expect(
      auditProposalDetail({
        source,
        findings: [{ place: place(), text }],
        link: { proposalNumber: 3, workItem, seenAt: [T1, T3] },
      }),
    ).toEqual(expect.objectContaining({ workItem, recurrences: 1 }));
  });
});
