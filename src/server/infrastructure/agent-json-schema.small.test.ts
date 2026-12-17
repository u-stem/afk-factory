import { describe, expect, test } from "bun:test";

import { z } from "zod";

import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

function schemaOf(asked: z.ZodType): unknown {
  return JSON.parse(toAgentJsonSchema(asked));
}

describe("toAgentJsonSchema", () => {
  test("describes the fields, the required ones, and the enum values", () => {
    expect(
      schemaOf(
        z.object({
          kind: z.enum(["a", "b"]),
          note: z.string().optional(),
        }),
      ),
    ).toEqual({
      type: "object",
      properties: {
        kind: { type: "string", enum: ["a", "b"] },
        note: { type: "string" },
      },
      required: ["kind"],
    });
  });

  test("leaves out the dialect mark", () => {
    expect(schemaOf(z.object({}))).not.toHaveProperty("$schema");
  });

  test("does not refuse the fields that an object does not know", () => {
    expect(schemaOf(z.object({ a: z.string() }))).not.toHaveProperty(
      "additionalProperties",
    );
  });

  test("refuses the fields that a strict object does not know", () => {
    expect(schemaOf(z.strictObject({ a: z.string() }))).toMatchObject({
      additionalProperties: false,
    });
  });

  test("writes a nullable string as a type that has null", () => {
    expect(schemaOf(z.object({ a: z.string().nullable() }))).toMatchObject({
      properties: { a: { type: ["string", "null"] } },
    });
  });

  test("keeps the limits of the length and of the count", () => {
    expect(schemaOf(z.array(z.string().min(1).max(3)).max(4))).toEqual({
      type: "array",
      maxItems: 4,
      items: { type: "string", minLength: 1, maxLength: 3 },
    });
  });

  test("does not bound an integer by the safe range", () => {
    expect(schemaOf(z.int())).toEqual({ type: "integer" });
  });

  test("does not bound a nullable integer by the safe range", () => {
    expect(schemaOf(z.int().nullable())).toEqual({
      type: ["integer", "null"],
    });
  });

  test("keeps a bound of an integer that the asked form wrote", () => {
    expect(schemaOf(z.int().min(1).max(9))).toEqual({
      type: "integer",
      minimum: 1,
      maximum: 9,
    });
  });

  test("does not write a number that is not an integer as one", () => {
    expect(schemaOf(z.number())).toEqual({ type: "number" });
  });
});
