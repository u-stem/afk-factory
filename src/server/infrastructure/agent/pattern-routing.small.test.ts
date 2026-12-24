import { describe, expect, test } from "bun:test";

import { PATTERN_ROUTING_LIMITS } from "@/server/domain/pattern-routing";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import { PATTERN_ROUTING_FORMAT } from "@/server/infrastructure/agent/pattern-routing";

const ANSWER = {
  openDecisions: true,
  unclearDoneCondition: false,
  largeChange: true,
  hardToUndo: true,
  defectReport: true,
  reason: "決めることが残っている",
};

describe("PATTERN_ROUTING_FORMAT.parse", () => {
  test("reads the findings", () => {
    expect(PATTERN_ROUTING_FORMAT.parse(ANSWER)?.findings).toEqual({
      openDecisions: true,
      unclearDoneCondition: false,
      largeChange: true,
      hardToUndo: true,
    });
  });

  test("refuses an answer that does not say whether the change is hard to undo", () => {
    const { hardToUndo: _hardToUndo, ...rest } = ANSWER;

    expect(PATTERN_ROUTING_FORMAT.parse(rest)).toBeUndefined();
  });

  test("refuses an answer that does not say whether the change is large", () => {
    const { largeChange: _largeChange, ...rest } = ANSWER;

    expect(PATTERN_ROUTING_FORMAT.parse(rest)).toBeUndefined();
  });

  test("reads whether the item reports a defect", () => {
    expect(PATTERN_ROUTING_FORMAT.parse(ANSWER)?.defectReport).toBe(true);
  });

  test("refuses an answer that does not say whether the item reports a defect", () => {
    const { defectReport: _defectReport, ...rest } = ANSWER;

    expect(PATTERN_ROUTING_FORMAT.parse(rest)).toBeUndefined();
  });

  test("reads the reason", () => {
    expect(PATTERN_ROUTING_FORMAT.parse(ANSWER)?.reason).toBe(
      "決めることが残っている",
    );
  });

  test("removes terminal controls from the reason", () => {
    expect(
      PATTERN_ROUTING_FORMAT.parse({
        ...ANSWER,
        reason: "\u001b[31m残り\u0007",
      })?.reason,
    ).toBe("[31m残り");
  });

  test("removes the characters that reorder or hide the reason", () => {
    // 向きを変える文字、幅のない文字、タグ文字
    const reason = "残り\u202E\u200B\u{E0041}あり";

    expect(PATTERN_ROUTING_FORMAT.parse({ ...ANSWER, reason })?.reason).toBe(
      "残りあり",
    );
  });

  test("puts the reason on one line", () => {
    const reason = "一行目\n二行目\r\n\t三行目";

    expect(PATTERN_ROUTING_FORMAT.parse({ ...ANSWER, reason })?.reason).toBe(
      "一行目 二行目 三行目",
    );
  });

  test("cuts a reason over the limit instead of refusing the findings", () => {
    const reason = "あ".repeat(PATTERN_ROUTING_LIMITS.reasonLength + 50);

    expect(PATTERN_ROUTING_FORMAT.parse({ ...ANSWER, reason })?.reason).toBe(
      "あ".repeat(PATTERN_ROUTING_LIMITS.reasonLength),
    );
  });

  test("keeps the longest reason that is allowed", () => {
    const reason = "あ".repeat(PATTERN_ROUTING_LIMITS.reasonLength);

    expect(PATTERN_ROUTING_FORMAT.parse({ ...ANSWER, reason })?.reason).toBe(
      reason,
    );
  });

  test.each([
    ["an empty reason", ""],
    ["a blank reason", "  \n"],
    ["a reason with nothing visible", "\u200B\u202E\u{E0041}"],
  ])("reads %s as no reason", (_case, reason) => {
    expect(
      PATTERN_ROUTING_FORMAT.parse({ ...ANSWER, reason })?.reason,
    ).toBeNull();
  });

  test.each([
    ["nothing", undefined],
    ["not an object", "answer"],
    ["an empty object", {}],
    ["no reason", { openDecisions: true, unclearDoneCondition: false }],
    ["no openDecisions", { unclearDoneCondition: false, reason: "x" }],
    ["no unclearDoneCondition", { openDecisions: true, reason: "x" }],
    ["a finding that is not a boolean", { ...ANSWER, openDecisions: "true" }],
    ["a finding that is a number", { ...ANSWER, unclearDoneCondition: 0 }],
    ["a reason that is not a string", { ...ANSWER, reason: 1 }],
    ["an extra field", { ...ANSWER, pattern: "requirements_first" }],
  ])("returns undefined (%s)", (_case, value) => {
    expect(PATTERN_ROUTING_FORMAT.parse(value)).toBeUndefined();
  });
});

describe("PATTERN_ROUTING_FORMAT.jsonSchema", () => {
  const schema: unknown = JSON.parse(PATTERN_ROUTING_FORMAT.jsonSchema);

  test("names the findings, which the fake agent tells apart", () => {
    expect(schema).toMatchObject({
      properties: {
        openDecisions: { type: "boolean" },
        unclearDoneCondition: { type: "boolean" },
        largeChange: { type: "boolean" },
        hardToUndo: { type: "boolean" },
        defectReport: { type: "boolean" },
      },
    });
  });

  test("mirrors the length limit of the reason", () => {
    expect(schema).toMatchObject({
      properties: {
        reason: { maxLength: PATTERN_ROUTING_LIMITS.reasonLength },
      },
    });
  });

  test("requires every field", () => {
    expect(schema).toMatchObject({
      required: [
        "openDecisions",
        "unclearDoneCondition",
        "largeChange",
        "hardToUndo",
        "defectReport",
        "reason",
      ],
    });
  });

  test("refuses fields that the format does not know", () => {
    expect(schema).toMatchObject({ additionalProperties: false });
  });

  test("accepts an answer that the format reads", () => {
    expect(satisfiesJsonSchema(PATTERN_ROUTING_FORMAT.jsonSchema, ANSWER)).toBe(
      true,
    );
  });

  test("does not accept an answer without the findings", () => {
    expect(
      satisfiesJsonSchema(PATTERN_ROUTING_FORMAT.jsonSchema, { reason: "x" }),
    ).toBe(false);
  });
});
