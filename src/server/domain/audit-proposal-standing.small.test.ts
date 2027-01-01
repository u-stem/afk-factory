import { describe, expect, test } from "bun:test";

import {
  AUDIT_PROPOSAL_TREATMENTS,
  type AuditedWork,
  type AuditProposalHistory,
  type AuditProposalLinkedItem,
  countAudits,
  isAfterFix,
  isAuditProposalTreatment,
  standingOf,
} from "@/server/domain/audit-proposal-standing";

const BEFORE = new Date("2026-12-01T00:00:00.000Z");
const FIXED = new Date("2026-12-02T00:00:00.000Z");
const AFTER = new Date("2026-12-03T00:00:00.000Z");

const work = (overrides: Partial<AuditedWork> = {}): AuditedWork => ({
  workItemId: "audit-1",
  severity: "moderate",
  startedAt: BEFORE,
  ...overrides,
});

const item = (
  overrides: Partial<AuditProposalLinkedItem> = {},
): AuditProposalLinkedItem => ({
  id: "w1",
  number: 90,
  status: "done",
  finishedAt: FIXED,
  deleted: false,
  ...overrides,
});

const history = (
  overrides: Partial<AuditProposalHistory> = {},
): AuditProposalHistory => ({
  treatment: "open",
  workItem: null,
  sightings: [work()],
  ...overrides,
});

const ONE_AFTER = [work(), work({ workItemId: "audit-2", startedAt: AFTER })];
const TWO_AFTER = [
  ...ONE_AFTER,
  work({ workItemId: "audit-3", startedAt: AFTER }),
];

describe("the treatments of a proposal", () => {
  test.each([...AUDIT_PROPOSAL_TREATMENTS])("accept the word %s", (word) => {
    expect(isAuditProposalTreatment(word)).toBe(true);
  });

  test("refuse a word that is not a treatment", () => {
    expect(isAuditProposalTreatment("done")).toBe(false);
  });
});

describe("countAudits", () => {
  test("counts two findings of one audit as one", () => {
    expect(countAudits([work(), work(), work({ workItemId: "b" })])).toBe(2);
  });
});

describe("isAfterFix", () => {
  test.each<[string, AuditProposalLinkedItem | null, Date | null, boolean]>([
    ["the work started after the item was done", item(), AFTER, true],
    ["the work started before the item was done", item(), BEFORE, false],
    ["the work started when the item was done", item(), FIXED, false],
    ["the start of the work is unknown", item(), null, false],
    ["the item has no finish time", item({ finishedAt: null }), AFTER, false],
    [
      "the item is in progress",
      item({ status: "running", finishedAt: null }),
      AFTER,
      false,
    ],
    ["the item was canceled", item({ status: "canceled" }), AFTER, false],
    ["no item is linked", null, AFTER, false],
  ])("answers when %s", (_case, workItem, startedAt, expected) => {
    expect(isAfterFix(workItem, { startedAt })).toBe(expected);
  });
});

describe("standingOf", () => {
  test.each<[string, Partial<AuditProposalHistory>, unknown]>([
    [
      "waits when one audit raised it",
      {},
      { state: "once", recurrences: 0, needsItem: false },
    ],
    [
      "waits when one audit raised it twice",
      { sightings: [work(), work()] },
      { state: "once", recurrences: 0, needsItem: false },
    ],
    [
      "needs a task when two audits raised it",
      { sightings: [work(), work({ workItemId: "audit-2" })] },
      { state: "candidate", recurrences: 0, needsItem: true },
    ],
    [
      "needs a task when one audit raised it as critical",
      { sightings: [work({ severity: "critical" })] },
      { state: "candidate", recurrences: 0, needsItem: true },
    ],
    [
      "needs no task while its task is in progress",
      {
        treatment: "accepted",
        workItem: item({ status: "running", finishedAt: null }),
        sightings: TWO_AFTER,
      },
      { state: "linked", recurrences: 0, needsItem: false },
    ],
    [
      "needs no task when one audit of later work raised it",
      { treatment: "accepted", workItem: item(), sightings: ONE_AFTER },
      { state: "linked", recurrences: 1, needsItem: false },
    ],
    [
      "needs another task when two audits of later work raised it",
      { treatment: "accepted", workItem: item(), sightings: TWO_AFTER },
      { state: "linked", recurrences: 2, needsItem: true },
    ],
    [
      "needs another task when an audit of later work raised it as critical",
      {
        treatment: "accepted",
        workItem: item(),
        sightings: [work({ severity: "critical", startedAt: AFTER })],
      },
      { state: "linked", recurrences: 1, needsItem: true },
    ],
    [
      "needs no task when a person canceled its task",
      {
        treatment: "accepted",
        workItem: item({ status: "canceled" }),
        sightings: TWO_AFTER,
      },
      { state: "dismissed", recurrences: 0, needsItem: false },
    ],
    [
      "needs no task when a person deleted its task before it was done",
      {
        treatment: "accepted",
        workItem: item({ status: "todo", finishedAt: null, deleted: true }),
        sightings: TWO_AFTER,
      },
      { state: "dismissed", recurrences: 0, needsItem: false },
    ],
    [
      "keeps counting after a person deleted its finished task",
      {
        treatment: "accepted",
        workItem: item({ deleted: true }),
        sightings: TWO_AFTER,
      },
      { state: "linked", recurrences: 2, needsItem: true },
    ],
    [
      "needs no task when its task is gone",
      { treatment: "accepted", sightings: TWO_AFTER },
      { state: "dismissed", recurrences: 0, needsItem: false },
    ],
    [
      "needs no task when a person dismissed it",
      { treatment: "dismissed", sightings: TWO_AFTER },
      { state: "dismissed", recurrences: 0, needsItem: false },
    ],
    [
      "needs no task when a person dismissed it after its task was done",
      { treatment: "dismissed", workItem: item(), sightings: TWO_AFTER },
      { state: "dismissed", recurrences: 0, needsItem: false },
    ],
  ])("%s", (_case, overrides, expected) => {
    expect<unknown>(standingOf(history(overrides))).toEqual(expected);
  });
});
