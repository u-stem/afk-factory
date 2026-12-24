import { describe, expect, test } from "bun:test";

import type { CoordinationAnswer } from "@/server/domain/review-coordination";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import { REVIEW_COORDINATION_FORMAT } from "@/server/infrastructure/review-coordination";

const ANSWER: CoordinationAnswer = {
  summary: "Nothing is left.",
  merged: [{ keep: 1, duplicates: [2], aspect: "security" }],
  dropped: [{ number: 3, reason: "Guarded.", path: "src/a.ts", line: 2 }],
};

describe("REVIEW_COORDINATION_FORMAT", () => {
  test("reads an answer that its schema accepts", () => {
    expect([
      satisfiesJsonSchema(REVIEW_COORDINATION_FORMAT.jsonSchema, ANSWER),
      REVIEW_COORDINATION_FORMAT.parse(ANSWER),
    ]).toEqual([true, ANSWER]);
  });

  test("reads an unknown aspect and an unreadable place as none", () => {
    expect(
      REVIEW_COORDINATION_FORMAT.parse({
        ...ANSWER,
        merged: [{ keep: 1, duplicates: [2], aspect: "speed" }],
        dropped: [{ number: 3, reason: "Guarded.", path: 1, line: "two" }],
      }),
    ).toMatchObject({
      merged: [{ aspect: null }],
      dropped: [{ path: null, line: null }],
    });
  });

  test("reads lists that are left out as empty", () => {
    expect(REVIEW_COORDINATION_FORMAT.parse({ summary: "Fine." })).toEqual({
      summary: "Fine.",
      merged: [],
      dropped: [],
    });
  });

  test("does not read an answer of another shape", () => {
    expect(REVIEW_COORDINATION_FORMAT.parse({ dropped: [] })).toBeUndefined();
  });
});
