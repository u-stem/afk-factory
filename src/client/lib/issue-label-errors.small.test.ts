import { describe, expect, test } from "bun:test";

import { describeIssueLabelPrefixError } from "@/client/lib/issue-label-errors";

describe("describeIssueLabelPrefixError", () => {
  test("asks for an input when the prefix is empty", () => {
    expect(describeIssueLabelPrefixError({ code: "required" })).toBe(
      "入力してください。",
    );
  });

  test("names the characters that the prefix can use", () => {
    expect(describeIssueLabelPrefixError({ code: "invalid_value" })).toBe(
      "小文字の英数字とハイフンで、先頭は英数字にしてください。",
    );
  });

  test("shows the limit that the server returned", () => {
    expect(describeIssueLabelPrefixError({ code: "too_long", max: 44 })).toBe(
      "44文字以内で入力してください。",
    );
  });

  test("tells that the shape of the input is wrong", () => {
    expect(describeIssueLabelPrefixError({ code: "invalid_type" })).toBe(
      "入力の形式が正しくありません。",
    );
  });
});
