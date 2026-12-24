import { describe, expect, test } from "bun:test";

import { REQUIREMENTS_FIELD_LIMITS } from "@/server/domain/requirements";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import {
  parseStoredRequirements,
  REQUIREMENTS_FORMAT,
  stringifyRequirements,
} from "@/server/infrastructure/requirements-format";

const VALID = {
  summary: "Search the posts by keyword",
  acceptanceCriteria: ["A keyword narrows the list to matching titles."],
  constraints: [],
  outOfScope: ["Searching the body of a post"],
  openQuestions: ["Should the search ignore case?"],
};

describe("REQUIREMENTS_FORMAT.jsonSchema", () => {
  test("names the five fields as required", () => {
    expect(JSON.parse(REQUIREMENTS_FORMAT.jsonSchema).required).toEqual([
      "summary",
      "acceptanceCriteria",
      "constraints",
      "outOfScope",
      "openQuestions",
    ]);
  });

  test("does not put a limit of the length or of the count in the schema", () => {
    expect(REQUIREMENTS_FORMAT.jsonSchema).not.toMatch(
      /maxLength|minLength|maxItems|minItems/,
    );
  });

  test("is satisfied by the answer that the reader reads", () => {
    expect(satisfiesJsonSchema(REQUIREMENTS_FORMAT.jsonSchema, VALID)).toBe(
      true,
    );
  });

  test("asks for more than the reader needs", () => {
    expect(
      satisfiesJsonSchema(REQUIREMENTS_FORMAT.jsonSchema, { summary: "S" }),
    ).toBe(false);
  });
});

describe("REQUIREMENTS_FORMAT.parse", () => {
  test("reads an answer of the shape", () => {
    expect(REQUIREMENTS_FORMAT.parse(VALID)).toEqual({
      kind: "read",
      requirements: VALID,
    });
  });

  test("takes the lists that were left out as empty", () => {
    expect(
      REQUIREMENTS_FORMAT.parse({
        summary: "S",
        acceptanceCriteria: ["C"],
      }),
    ).toEqual({
      kind: "read",
      requirements: {
        summary: "S",
        acceptanceCriteria: ["C"],
        constraints: [],
        outOfScope: [],
        openQuestions: [],
      },
    });
  });

  test("does not cut a field over the limit, and says which one", () => {
    expect(
      REQUIREMENTS_FORMAT.parse({
        ...VALID,
        summary: "s".repeat(REQUIREMENTS_FIELD_LIMITS.summary + 10),
      }),
    ).toEqual({
      kind: "over_limit",
      exceeded: [
        { field: "summary", limit: REQUIREMENTS_FIELD_LIMITS.summary },
      ],
    });
  });

  test.each([
    ["not an object", "text"],
    ["null", null],
    ["a summary that is not text", { ...VALID, summary: 1 }],
    [
      "criteria that are not a list",
      { ...VALID, acceptanceCriteria: "A keyword narrows the list." },
    ],
    ["an empty summary", { ...VALID, summary: "" }],
    ["no acceptance criteria", { ...VALID, acceptanceCriteria: [] }],
    ["only blank acceptance criteria", { ...VALID, acceptanceCriteria: [" "] }],
  ])("reads nothing from %s", (_case, value) => {
    expect(REQUIREMENTS_FORMAT.parse(value)).toEqual({ kind: "invalid" });
  });
});

describe("parseStoredRequirements", () => {
  test("reads back stored requirements", () => {
    expect(parseStoredRequirements(stringifyRequirements(VALID))).toEqual(
      VALID,
    );
  });

  test("does not cut a stored field that is over the limit", () => {
    const summary = "a".repeat(REQUIREMENTS_FIELD_LIMITS.summary + 5);

    expect(
      parseStoredRequirements(stringifyRequirements({ ...VALID, summary }))
        ?.summary,
    ).toBe(summary);
  });

  test.each([
    ["text that is not JSON", "not json"],
    ["JSON of another shape", '{"summary":1}'],
    ["a JSON array", "[]"],
  ])("reads nothing from %s", (_case, text) => {
    expect(parseStoredRequirements(text)).toBeUndefined();
  });
});

describe("stringifyRequirements", () => {
  test("reads back requirements of before they had conditions to keep", () => {
    const { constraints: _constraints, ...before } = VALID;

    expect(parseStoredRequirements(JSON.stringify(before))).toEqual({
      ...VALID,
      constraints: [],
    });
  });

  test("writes the five fields only", () => {
    const withExtra = { ...VALID, extra: 1 };

    expect(Object.keys(JSON.parse(stringifyRequirements(withExtra)))).toEqual([
      "summary",
      "acceptanceCriteria",
      "constraints",
      "outOfScope",
      "openQuestions",
    ]);
  });
});
