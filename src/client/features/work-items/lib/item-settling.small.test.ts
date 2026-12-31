import { describe, expect, test } from "bun:test";

import { settlesSoon } from "@/client/features/work-items/lib/item-settling";

const ASKED_AT = "2026-12-31T00:00:00.000Z";
const JUST_AFTER = Date.parse(ASKED_AT) + 5_000;
const STOP = {
  state: "unanswered",
  brief: null,
  agentMessage: "Which one?",
  askedAt: ASKED_AT,
} as const;
const BRIEF = {
  kind: "stuck",
  headline: "A",
  facts: [],
  questions: [],
} as const;
const CALM = { issueLeftover: null, inputRequest: null };

describe("settlesSoon", () => {
  test("is true while the factory closes the Issue that was left", () => {
    expect(
      settlesSoon({ ...CALM, issueLeftover: { state: "closing" } }, JUST_AFTER),
    ).toBe(true);
  });

  test("is true just after a stop, while its brief is being made", () => {
    expect(settlesSoon({ ...CALM, inputRequest: STOP }, JUST_AFTER)).toBe(true);
  });

  test.each([
    ["the item does not wait", null, JUST_AFTER],
    ["the brief is there", { ...STOP, brief: BRIEF }, JUST_AFTER],
    ["there is no message", { ...STOP, agentMessage: null }, JUST_AFTER],
    ["it was answered", { ...STOP, state: "queued" as const }, JUST_AFTER],
    ["no brief came in time", STOP, Date.parse(ASKED_AT) + 150_000],
  ])("is false when %s", (_name, inputRequest, now) => {
    expect(settlesSoon({ ...CALM, inputRequest }, now)).toBe(false);
  });
});
