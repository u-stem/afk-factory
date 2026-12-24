import { describe, expect, test } from "bun:test";

import {
  PRE_PR_FIX_REPLIES_TOTAL_MAX_LENGTH,
  PRE_PR_FIX_REPLY_MAX_LENGTH,
} from "@/server/domain/pre-pr-review-fix";
import type { ReviewFinding } from "@/server/domain/pull-request-review";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import { FINDING_ANSWERS_FORMAT } from "@/server/infrastructure/agent/finding-answers";

function answer(finding: number, overrides: Record<string, unknown> = {}) {
  return { finding, status: "fixed", reply: `Reply ${finding}`, ...overrides };
}

type Asked = Pick<ReviewFinding, "label" | "depth">;

const MUST: Asked = { label: "must", depth: "traced" };
const GUESS: Asked = { label: "must", depth: "guessed" };
const NITS: Asked = { label: "nits", depth: null };
const IMO: Asked = { label: "imo", depth: null };
const QUESTION: Asked = { label: "q", depth: null };

const MUST_AND_Q: readonly Asked[] = [MUST, QUESTION];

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

    expect(FINDING_ANSWERS_FORMAT.parse(value, [MUST])?.[0]?.reply).toBe(
      "Done.",
    );
  });

  test("accepts a reply of the maximum length", () => {
    const value = {
      answers: [answer(1, { reply: "a".repeat(PRE_PR_FIX_REPLY_MAX_LENGTH) })],
    };

    expect(FINDING_ANSWERS_FORMAT.parse(value, [MUST])).toHaveLength(1);
  });

  test("accepts a fix and a decline for a finding that is not a question", () => {
    const value = {
      answers: [answer(1, { status: "declined" }), answer(2)],
    };

    expect(
      FINDING_ANSWERS_FORMAT.parse(value, [IMO, NITS])?.map((a) => a.status),
    ).toEqual(["declined", "fixed"]);
  });

  test.each([
    ["traced", MUST],
    ["guessed", GUESS],
  ])("accepts an unconfirmed answer to a %s finding", (_depth, finding) => {
    const value = { answers: [answer(1, { status: "unconfirmed" })] };

    expect(FINDING_ANSWERS_FORMAT.parse(value, [finding])?.[0]?.status).toBe(
      "unconfirmed",
    );
  });

  test.each([
    ["nothing", undefined, [MUST]],
    ["not an object", "done", [MUST]],
    ["no answers", {}, [MUST]],
    ["an empty reply", { answers: [answer(1, { reply: "  " })] }, [MUST]],
    [
      "a reply with nothing but invisible characters",
      { answers: [answer(1, { reply: "\u200b" })] },
      [MUST],
    ],
    [
      "a reply over the limit",
      {
        answers: [
          answer(1, { reply: "a".repeat(PRE_PR_FIX_REPLY_MAX_LENGTH + 1) }),
        ],
      },
      [MUST],
    ],
    [
      "a status that is not known",
      { answers: [answer(1, { status: "unfixed" })] },
      [MUST],
    ],
    ["a number that is not an integer", { answers: [answer(1.5)] }, [MUST]],
    ["a missing finding", { answers: [answer(1)] }, [MUST, QUESTION]],
    ["an extra answer", { answers: [answer(1), answer(2)] }, [MUST]],
    [
      "a repeated number",
      { answers: [answer(1), answer(1)] },
      [MUST, QUESTION],
    ],
    ["a number out of range", { answers: [answer(2)] }, [MUST]],
    [
      "an answer to a finding that is not a question",
      { answers: [answer(1, { status: "answered" })] },
      [MUST],
    ],
    [
      "an unconfirmed answer to a finding that was reproduced",
      { answers: [answer(1, { status: "unconfirmed" })] },
      [{ label: "must", depth: "reproduced" }],
    ],
  ] satisfies [string, unknown, readonly Asked[]][])(
    "returns nothing for %s",
    (_name, value, findings) => {
      expect(FINDING_ANSWERS_FORMAT.parse(value, findings)).toBeUndefined();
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
        Array.from({ length: count }, () => IMO),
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
