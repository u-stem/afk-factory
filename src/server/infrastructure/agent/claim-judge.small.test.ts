import { describe, expect, test } from "bun:test";

import { CLAIM_JUDGE_LIMITS } from "@/server/domain/pr-claim-check";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import { CLAIM_JUDGE_FORMAT } from "@/server/infrastructure/agent/claim-judge";

const ONE = {
  quote: "全部通った",
  verdict: "contradicted",
  reason: "失敗した",
} as const;

describe("CLAIM_JUDGE_FORMAT.parse", () => {
  test("reads the claims in the order of the answer", () => {
    const second = {
      ...ONE,
      quote: "e2e も通った",
      verdict: "unsupported",
    } as const;

    expect(CLAIM_JUDGE_FORMAT.parse({ claims: [ONE, second] })).toEqual([
      ONE,
      second,
    ]);
  });

  test("reads an empty list as no claim", () => {
    expect(CLAIM_JUDGE_FORMAT.parse({ claims: [] })).toEqual([]);
  });

  test("accepts the most claims that are allowed", () => {
    const claims = Array.from({ length: CLAIM_JUDGE_LIMITS.claims }, () => ONE);

    expect(CLAIM_JUDGE_FORMAT.parse({ claims })?.length).toBe(
      CLAIM_JUDGE_LIMITS.claims,
    );
  });

  test("accepts the longest quote and reason that are allowed", () => {
    const longest = {
      ...ONE,
      quote: "あ".repeat(CLAIM_JUDGE_LIMITS.quote),
      reason: "い".repeat(CLAIM_JUDGE_LIMITS.reason),
    };

    expect(CLAIM_JUDGE_FORMAT.parse({ claims: [longest] })).toEqual([longest]);
  });

  test.each([
    ["nothing", undefined],
    ["not an object", "claims"],
    ["no claims", {}],
    ["claims that are not an array", { claims: "x" }],
    ["a claim that is not an object", { claims: ["x"] }],
    [
      "a claim without a quote",
      { claims: [{ verdict: "unsupported", reason: "x" }] },
    ],
    [
      "a claim without a reason",
      { claims: [{ quote: "x", verdict: "unsupported" }] },
    ],
    ["a mark that is not known", { claims: [{ ...ONE, verdict: "maybe" }] }],
    ["a quote that is not a string", { claims: [{ ...ONE, quote: 1 }] }],
    [
      "a quote over the limit",
      { claims: [{ ...ONE, quote: "a".repeat(CLAIM_JUDGE_LIMITS.quote + 1) }] },
    ],
    [
      "a reason over the limit",
      {
        claims: [{ ...ONE, reason: "a".repeat(CLAIM_JUDGE_LIMITS.reason + 1) }],
      },
    ],
    [
      "too many claims",
      {
        claims: Array.from(
          { length: CLAIM_JUDGE_LIMITS.claims + 1 },
          () => ONE,
        ),
      },
    ],
    ["an extra field on the claim", { claims: [{ ...ONE, extra: 1 }] }],
    ["an extra field on the answer", { claims: [], note: "x" }],
  ])("returns undefined (%s)", (_case, value) => {
    expect(CLAIM_JUDGE_FORMAT.parse(value)).toBeUndefined();
  });
});

describe("CLAIM_JUDGE_FORMAT.jsonSchema", () => {
  const schema: unknown = JSON.parse(CLAIM_JUDGE_FORMAT.jsonSchema);

  test("mirrors the limits of the domain", () => {
    expect(schema).toMatchObject({
      properties: {
        claims: {
          maxItems: CLAIM_JUDGE_LIMITS.claims,
          items: {
            properties: {
              quote: { maxLength: CLAIM_JUDGE_LIMITS.quote },
              reason: { maxLength: CLAIM_JUDGE_LIMITS.reason },
            },
          },
        },
      },
    });
  });

  test("refuses fields that the format does not know", () => {
    expect(schema).toMatchObject({ additionalProperties: false });
  });

  test("refuses fields that a claim does not know", () => {
    expect(schema).toMatchObject({
      properties: { claims: { items: { additionalProperties: false } } },
    });
  });

  test("accepts an answer that the reader reads", () => {
    expect(
      satisfiesJsonSchema(CLAIM_JUDGE_FORMAT.jsonSchema, { claims: [ONE] }),
    ).toBe(true);
  });

  test("refuses an answer that the reader refuses", () => {
    expect(
      satisfiesJsonSchema(CLAIM_JUDGE_FORMAT.jsonSchema, {
        claims: [{ ...ONE, verdict: "maybe" }],
      }),
    ).toBe(false);
  });
});
