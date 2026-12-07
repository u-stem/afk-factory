import { describe, expect, test } from "bun:test";

import { z } from "zod";

import { acknowledged, success } from "@/server/presentation/mcp-results";

const idOnly = z.object({ id: z.string() });

describe("success", () => {
  test("returns the JSON as text for a model that reads only the text", () => {
    expect(success(idOnly, { id: "a" }).content).toEqual([
      { type: "text", text: '{"id":"a"}' },
    ]);
  });

  test("returns the same value as structured content", () => {
    expect(success(idOnly, { id: "a" }).structuredContent).toEqual({
      id: "a",
    });
  });

  test("leaves out a field that the schema does not name", () => {
    // 型の検査は、余分な項目を持つ値を通す。実行時にも、ツールの結果へは出さない。
    const value = { id: "a", sessionId: "secret" };

    expect(success(idOnly, value).structuredContent).toEqual({ id: "a" });
  });

  test("throws for a value that does not fit the schema", () => {
    const value = JSON.parse('{"ok":false}');

    expect(() => success(acknowledged, value)).toThrow();
  });

  test("does not mark the result as an error", () => {
    expect(success(idOnly, { id: "a" }).isError).toBeUndefined();
  });
});
