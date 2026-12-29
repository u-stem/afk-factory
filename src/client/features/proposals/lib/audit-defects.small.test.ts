import { describe, expect, test } from "bun:test";

import { defectTextOf } from "@/client/features/proposals/lib/audit-defects";

describe("defectTextOf", () => {
  test("splits the first paragraph from the evidence", () => {
    expect(
      defectTextOf("注文した人が、二重に請求されます。\n\n**観察**\n\n- `pay`"),
    ).toEqual({
      summary: "注文した人が、二重に請求されます。",
      evidence: "**観察**\n\n- `pay`",
    });
  });

  test("keeps the lines of the first paragraph together", () => {
    expect(defectTextOf("1行目です。\n2行目です。\n \n根拠").summary).toBe(
      "1行目です。\n2行目です。",
    );
  });

  test("has no evidence when the body is one paragraph", () => {
    expect(defectTextOf("困ります。")).toEqual({
      summary: "困ります。",
      evidence: "",
    });
  });

  test.each([
    ["a bold heading", "**観察したこと**\n\n本文"],
    ["a heading", "## 観察\n\n本文"],
    ["a list", "- 1つ目\n\n本文"],
    ["a numbered list", "1. 1つ目\n\n本文"],
    ["a table", "| a | b |\n\n本文"],
    ["a code block", "```\nx\n```\n\n本文"],
    ["a quote", "> 引用\n\n本文"],
    ["nothing", "  "],
  ])("does not split a body that starts with %s", (_case, body) => {
    expect(defectTextOf(body)).toEqual({
      summary: undefined,
      evidence: body.trim(),
    });
  });
});
