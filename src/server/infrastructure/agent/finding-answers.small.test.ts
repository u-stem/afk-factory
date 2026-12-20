import { describe, expect, test } from "bun:test";

import {
  PRE_PR_FIX_REPLIES_TOTAL_MAX_LENGTH,
  PRE_PR_FIX_REPLY_MAX_LENGTH,
} from "@/server/domain/pre-pr-review-fix";
import type { FindingLabel } from "@/server/domain/pull-request-review";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import { FINDING_ANSWERS_FORMAT } from "@/server/infrastructure/agent/finding-answers";

function answer(finding: number, overrides: Record<string, unknown> = {}) {
  return { finding, status: "fixed", reply: `Reply ${finding}`, ...overrides };
}

const MUST_AND_Q: readonly FindingLabel[] = ["must", "q"];

describe("FINDING_ANSWERS_FORMAT.parse", () => {
  test("reads one answer for each finding", () => {
    const value = {
      answers: [answer(1), answer(2, { status: "answered" })],
    };

    expect(FINDING_ANSWERS_FORMAT.parse(value, MUST_AND_Q)).toEqual([
      { finding: 1, status: "fixed", reply: "Reply 1" },
      { finding: 2, status: "answered", reply: "Reply 2" },
    ]);
  });

  test("returns the answers in the order of the findings", () => {
    const value = { answers: [answer(2), answer(1)] };

    expect(
      FINDING_ANSWERS_FORMAT.parse(value, MUST_AND_Q)?.map((a) => a.finding),
    ).toEqual([1, 2]);
  });

  test("removes the whitespace and the invisible characters around a reply", () => {
    const value = { answers: [answer(1, { reply: " \u200bDone.\n" })] };

    expect(FINDING_ANSWERS_FORMAT.parse(value, ["must"])?.[0]?.reply).toBe(
      "Done.",
    );
  });

  test("accepts a reply of the maximum length", () => {
    const value = {
      answers: [answer(1, { reply: "a".repeat(PRE_PR_FIX_REPLY_MAX_LENGTH) })],
    };

    expect(FINDING_ANSWERS_FORMAT.parse(value, ["must"])).toHaveLength(1);
  });

  test("accepts a fix and a decline for a finding that is not a question", () => {
    const value = {
      answers: [answer(1, { status: "declined" }), answer(2)],
    };

    expect(
      FINDING_ANSWERS_FORMAT.parse(value, ["imo", "nits"])?.map(
        (a) => a.status,
      ),
    ).toEqual(["declined", "fixed"]);
  });

  test.each([
    ["nothing", undefined, ["must"]],
    ["not an object", "done", ["must"]],
    ["no answers", {}, ["must"]],
    ["an empty reply", { answers: [answer(1, { reply: "  " })] }, ["must"]],
    [
      "a reply with nothing but invisible characters",
      { answers: [answer(1, { reply: "\u200b" })] },
      ["must"],
    ],
    [
      "a reply over the limit",
      {
        answers: [
          answer(1, { reply: "a".repeat(PRE_PR_FIX_REPLY_MAX_LENGTH + 1) }),
        ],
      },
      ["must"],
    ],
    [
      "a status that is not known",
      { answers: [answer(1, { status: "unfixed" })] },
      ["must"],
    ],
    ["a number that is not an integer", { answers: [answer(1.5)] }, ["must"]],
    ["a missing finding", { answers: [answer(1)] }, ["must", "q"]],
    ["an extra answer", { answers: [answer(1), answer(2)] }, ["must"]],
    ["a repeated number", { answers: [answer(1), answer(1)] }, ["must", "q"]],
    ["a number out of range", { answers: [answer(2)] }, ["must"]],
    [
      "an answer to a finding that is not a question",
      { answers: [answer(1, { status: "answered" })] },
      ["must"],
    ],
  ] satisfies [string, unknown, readonly FindingLabel[]][])(
    "returns nothing for %s",
    (_name, value, labels) => {
      expect(FINDING_ANSWERS_FORMAT.parse(value, labels)).toBeUndefined();
    },
  );

  test("returns nothing when all the replies together are too long", () => {
    const each = PRE_PR_FIX_REPLY_MAX_LENGTH;
    const count = Math.floor(PRE_PR_FIX_REPLIES_TOTAL_MAX_LENGTH / each) + 1;
    const value = {
      answers: Array.from({ length: count }, (_, index) =>
        answer(index + 1, { reply: "a".repeat(each) }),
      ),
    };

    expect(
      FINDING_ANSWERS_FORMAT.parse(
        value,
        Array.from({ length: count }, () => "imo" as const),
      ),
    ).toBeUndefined();
  });
});

describe("FINDING_ANSWERS_FORMAT.jsonSchema", () => {
  test("accepts an answer that the reader accepts", () => {
    expect(
      satisfiesJsonSchema(FINDING_ANSWERS_FORMAT.jsonSchema, {
        answers: [answer(1)],
      }),
    ).toBe(true);
  });

  test("refuses a status that is not asked", () => {
    expect(
      satisfiesJsonSchema(FINDING_ANSWERS_FORMAT.jsonSchema, {
        answers: [answer(1, { status: "unfixed" })],
      }),
    ).toBe(false);
  });
});
