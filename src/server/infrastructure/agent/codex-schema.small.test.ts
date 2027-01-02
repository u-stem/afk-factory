import { describe, expect, test } from "bun:test";

import { strictJsonSchema } from "@/server/infrastructure/agent/codex-schema";
import { REVIEW_REPORT_FORMAT } from "@/server/infrastructure/review-report";

const strict = (schema: unknown): unknown =>
  JSON.parse(strictJsonSchema(JSON.stringify(schema)));

const TEXT = { type: "string", maxLength: 9 };

describe("strictJsonSchema", () => {
  test("requires every field and refuses the others", () => {
    expect(
      strict({ type: "object", properties: { a: TEXT }, required: ["a"] }),
    ).toEqual({
      type: "object",
      properties: { a: TEXT },
      required: ["a"],
      additionalProperties: false,
    });
  });

  test("lets a field that could be left out be null", () => {
    expect(strict({ type: "object", properties: { a: TEXT } })).toEqual({
      type: "object",
      properties: { a: { anyOf: [TEXT, { type: "null" }] } },
      required: ["a"],
      additionalProperties: false,
    });
  });

  test("reaches the objects in lists and choices", () => {
    const loose = { type: "object", properties: { a: TEXT }, required: ["a"] };
    const closed = { ...loose, additionalProperties: false };
    expect(
      strict({
        type: "object",
        properties: {
          list: { type: "array", items: loose },
          choice: { anyOf: [loose, { type: "null" }] },
        },
        required: ["list", "choice"],
      }),
    ).toMatchObject({
      properties: {
        list: { type: "array", items: closed },
        choice: { anyOf: [closed, { type: "null" }] },
      },
    });
  });

  test("writes a choice of exactly one as a choice of any", () => {
    const loose = { type: "object", properties: { a: TEXT }, required: ["a"] };
    const closed = { ...loose, additionalProperties: false };
    expect(strict({ oneOf: [loose, TEXT] })).toEqual({
      anyOf: [closed, TEXT],
    });
  });

  test("leaves a part that is not an object as it is", () => {
    expect(
      strict({ type: "object", properties: { a: true }, required: ["a"] }),
    ).toMatchObject({ properties: { a: true } });
  });

  test("keeps a field whose name is a word of the schema", () => {
    expect(
      strict({
        type: "object",
        properties: { properties: TEXT, items: TEXT },
        required: ["properties", "items"],
      }),
    ).toMatchObject({ properties: { properties: TEXT, items: TEXT } });
  });
});

describe("the answers of a review", () => {
  test("a report is read when the fields that could be left out are null", () => {
    expect(
      REVIEW_REPORT_FORMAT.parse(
        {
          summary: "Fine.",
          findings: [],
          unverified: [],
          checked: [],
          previous: null,
          ranPrCode: null,
        },
        {
          headSha: "a".repeat(40),
          mode: "read_only",
          executed: false,
          ranCommand: false,
          stopReason: null,
          ciFailed: false,
          aspects: [],
        },
      ),
    ).toMatchObject({ summary: "Fine.", findings: [] });
  });
});
