import { describe, expect, test } from "bun:test";

import { CLAIM_JUDGE_FORMAT } from "@/server/infrastructure/agent/claim-judge";
import { strictJsonSchema } from "@/server/infrastructure/agent/codex-schema";
import { DESIGN_REFUTATION_FORMAT } from "@/server/infrastructure/design-refutation-format";
import { REVIEW_COORDINATION_FORMAT } from "@/server/infrastructure/review-coordination";
import {
  REVIEW_REPORT_FORMAT,
  REVIEW_TRIAGE_FORMAT,
} from "@/server/infrastructure/review-report";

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

// 厳格な形で受けられない所を、場所の名前で返す。
function looseParts(schema: unknown, path = "$"): string[] {
  if (Array.isArray(schema)) {
    return schema.flatMap((part, index) =>
      looseParts(part, `${path}[${index}]`),
    );
  }
  if (typeof schema !== "object" || schema === null) return [];
  const entries = new Map(Object.entries(schema));
  const own =
    entries.get("type") === "object" &&
    (entries.get("additionalProperties") !== false ||
      JSON.stringify(entries.get("required")) !==
        JSON.stringify(Object.keys(entries.get("properties") ?? {})))
      ? [path]
      : [];
  const unsupported = ["oneOf", "allOf", "not", "$ref"].filter((word) =>
    entries.has(word),
  );
  return [
    ...own,
    ...unsupported.map((word) => `${path}.${word}`),
    ...Array.from(entries).flatMap(([key, part]) =>
      looseParts(part, `${path}.${key}`),
    ),
  ];
}

describe("the answers of a review", () => {
  test.each([
    ["report", REVIEW_REPORT_FORMAT],
    ["triage", REVIEW_TRIAGE_FORMAT],
    ["claims", CLAIM_JUDGE_FORMAT],
    ["coordination", REVIEW_COORDINATION_FORMAT],
    ["objections", DESIGN_REFUTATION_FORMAT.objections],
  ])("the %s keeps to the strict form", (_name, { jsonSchema }) => {
    expect(looseParts(JSON.parse(strictJsonSchema(jsonSchema)))).toEqual([]);
  });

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
