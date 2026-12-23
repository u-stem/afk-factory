import { describe, expect, test } from "bun:test";

import type { IssueClosureRecord } from "@/server/domain/issue-closure";
import {
  isLeftoverCheckDue,
  type IssueLeftoverRecord,
  issueLeftoverStateOf,
  LEFTOVER_CHECK_DELAY_MS,
  needsLeftoverRead,
} from "@/server/domain/issue-leftover";

const AT = new Date("2026-12-20T00:00:00.000Z");
const OPEN: IssueLeftoverRecord = {
  openSeenAt: AT,
  unreadableAt: null,
  closedSeenAt: null,
  keptAt: null,
};
const PENDING: IssueClosureRecord = {
  requestedAt: AT,
  commentedAt: null,
  closedAt: null,
  gaveUpAt: null,
};
const CLOSED = { ...PENDING, closedAt: AT };
const GAVE_UP = { ...PENDING, gaveUpAt: AT };

describe("isLeftoverCheckDue", () => {
  test("waits for ten minutes", () => {
    expect(LEFTOVER_CHECK_DELAY_MS).toBe(600_000);
  });

  test.each([
    ["just before", -1, false],
    ["at", 0, true],
    ["after", 1, true],
  ])("decides %s the end of the wait", (_case, offset, expected) => {
    const now = new Date(AT.getTime() + LEFTOVER_CHECK_DELAY_MS + offset);

    expect(isLeftoverCheckDue(AT, now)).toBe(expected);
  });
});

describe("issueLeftoverStateOf", () => {
  test.each([
    ["never read", undefined, undefined, null],
    [
      "never read as open",
      { ...OPEN, openSeenAt: null, unreadableAt: AT },
      undefined,
      null,
    ],
    ["read as open", OPEN, undefined, "open"],
    [
      "open before, unreadable now",
      { ...OPEN, unreadableAt: AT },
      undefined,
      "unreadable",
    ],
    ["read as closed", { ...OPEN, closedSeenAt: AT }, undefined, null],
    ["kept open by a person", { ...OPEN, keptAt: AT }, undefined, null],
    [
      "kept open by a person after a plan gave up",
      { ...OPEN, keptAt: AT },
      GAVE_UP,
      null,
    ],
    ["a plan to close it", OPEN, PENDING, "closing"],
    ["a plan that closed it", OPEN, CLOSED, null],
    ["a plan that gave up", OPEN, GAVE_UP, "close_failed"],
    [
      "a plan that gave up, unreadable now",
      { ...OPEN, unreadableAt: AT },
      GAVE_UP,
      "unreadable",
    ],
  ] as const)("decides the state (%s)", (_case, record, closure, expected) => {
    expect(issueLeftoverStateOf(record, closure)).toBe(expected);
  });
});

describe("needsLeftoverRead", () => {
  test.each([
    ["never read", undefined, undefined, true],
    ["read as open", OPEN, undefined, true],
    ["read as closed", { ...OPEN, closedSeenAt: AT }, undefined, false],
    ["kept open by a person", { ...OPEN, keptAt: AT }, undefined, false],
    ["a plan to close it", OPEN, PENDING, false],
    ["a plan that closed it", OPEN, CLOSED, false],
    ["a plan that gave up", OPEN, GAVE_UP, true],
  ] as const)(
    "decides whether to read (%s)",
    (_case, record, closure, expected) => {
      expect(needsLeftoverRead(record, closure)).toBe(expected);
    },
  );
});
