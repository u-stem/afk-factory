import { describe, expect, test } from "bun:test";

import { READINESS_LIMITS } from "@/server/domain/work-item-readiness";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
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

  test("removes terminal controls from a text", () => {
    expect(
      READINESS_FORMAT.parse({ missing: [{ text: "\u001b[31m完了\u0007" }] }),
    ).toEqual(["[31m完了"]);
  });

  test("removes the characters that reorder or hide a text", () => {
    // 向きを変える文字、幅のない文字、タグ文字
    const text = "完了\u202E\u200B\u{E0041}の条件";

    expect(READINESS_FORMAT.parse({ missing: [{ text }] })).toEqual([
      "完了の条件",
    ]);
  });

  test("puts a text on one line", () => {
    const text = "一行目\n二行目\r\n\t三行目";

    expect(READINESS_FORMAT.parse({ missing: [{ text }] })).toEqual([
      "一行目 二行目 三行目",
    ]);
  });

  test("measures the length after the removal", () => {
    const text = `${"あ".repeat(READINESS_LIMITS.text)}\u200B\u200B`;

    expect(READINESS_FORMAT.parse({ missing: [{ text }] })).toEqual([
      "あ".repeat(READINESS_LIMITS.text),
    ]);
  });

  test("refuses the whole answer when a text has nothing visible left", () => {
    expect(
      READINESS_FORMAT.parse({
        missing: [{ text: "対象を書く" }, { text: "\u200B\u202E\u{E0041}" }],
      }),
    ).toBeUndefined();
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

  test("refuses fields that an entry does not know", () => {
    expect(schema).toMatchObject({
      properties: { missing: { items: { additionalProperties: false } } },
    });
  });

  test("refuses an empty text", () => {
    expect(schema).toMatchObject({
      properties: {
        missing: { items: { properties: { text: { minLength: 1 } } } },
      },
    });
  });

  test("asks for the list and for the text of an entry", () => {
    expect(schema).toMatchObject({
      required: ["missing"],
      properties: { missing: { items: { required: ["text"] } } },
    });
  });

  test("is satisfied by the answer that the reader reads", () => {
    expect(
      satisfiesJsonSchema(READINESS_FORMAT.jsonSchema, {
        missing: [{ text: "完了の条件を書いてください" }],
      }),
    ).toBe(true);
  });

  test("is not satisfied by a text over the limit", () => {
    expect(
      satisfiesJsonSchema(READINESS_FORMAT.jsonSchema, {
        missing: [{ text: "あ".repeat(READINESS_LIMITS.text + 1) }],
      }),
    ).toBe(false);
  });
});
