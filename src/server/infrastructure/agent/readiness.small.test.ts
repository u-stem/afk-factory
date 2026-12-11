import { describe, expect, test } from "bun:test";

import { READINESS_LIMITS } from "@/server/domain/work-item-readiness";
import { READINESS_FORMAT } from "@/server/infrastructure/agent/readiness";

describe("READINESS_FORMAT.parse", () => {
  test("reads the texts in order with the spaces trimmed", () => {
    const value = {
      missing: [
        { text: " 完了の条件を書いてください " },
        { text: "対象を書く" },
      ],
    };

    expect(READINESS_FORMAT.parse(value)).toEqual([
      "完了の条件を書いてください",
      "対象を書く",
    ]);
  });

  test("reads an empty list as nothing missing", () => {
    expect(READINESS_FORMAT.parse({ missing: [] })).toEqual([]);
  });

  test("accepts the most items that are allowed", () => {
    const missing = Array.from({ length: READINESS_LIMITS.items }, () => ({
      text: "x",
    }));

    expect(READINESS_FORMAT.parse({ missing })?.length).toBe(
      READINESS_LIMITS.items,
    );
  });

  test("accepts the longest text that is allowed", () => {
    const text = "あ".repeat(READINESS_LIMITS.text);

    expect(READINESS_FORMAT.parse({ missing: [{ text }] })).toEqual([text]);
  });

  test.each([
    ["nothing", undefined],
    ["not an object", "missing"],
    ["no missing", {}],
    ["missing is not an array", { missing: "x" }],
    ["an entry that is not an object", { missing: ["x"] }],
    ["an entry without text", { missing: [{}] }],
    ["a text that is not a string", { missing: [{ text: 1 }] }],
    ["a blank text", { missing: [{ text: "  \n" }] }],
    ["an empty text", { missing: [{ text: "" }] }],
    [
      "a text over the limit",
      { missing: [{ text: "a".repeat(READINESS_LIMITS.text + 1) }] },
    ],
    [
      "too many items",
      {
        missing: Array.from({ length: READINESS_LIMITS.items + 1 }, () => ({
          text: "x",
        })),
      },
    ],
    ["an extra field on the entry", { missing: [{ text: "x", extra: 1 }] }],
    ["an extra field on the answer", { missing: [], note: "x" }],
  ])("returns undefined (%s)", (_case, value) => {
    expect(READINESS_FORMAT.parse(value)).toBeUndefined();
  });
});

describe("READINESS_FORMAT.jsonSchema", () => {
  const schema: unknown = JSON.parse(READINESS_FORMAT.jsonSchema);

  test("mirrors the limits of the domain", () => {
    expect(schema).toMatchObject({
      properties: {
        missing: {
          maxItems: READINESS_LIMITS.items,
          items: {
            properties: { text: { maxLength: READINESS_LIMITS.text } },
          },
        },
      },
    });
  });

  test("refuses fields that the format does not know", () => {
    expect(schema).toMatchObject({ additionalProperties: false });
  });
});
