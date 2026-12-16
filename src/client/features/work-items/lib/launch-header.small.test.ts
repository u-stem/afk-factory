import { describe, expect, test } from "bun:test";

import { costHiddenClassOf } from "@/client/features/work-items/lib/launch-header";

const LONG_NAME = "PR 前のレビュー";

describe("costHiddenClassOf", () => {
  test("hides the cost of a plain short header only in a very narrow header", () => {
    expect(costHiddenClassOf("実装", [])).toBe("@max-[17.5rem]:sr-only");
  });

  test("keeps the cost in a header of a phone (366px = 22.9rem) with the mark of a failed call", () => {
    expect(costHiddenClassOf("実装", ["has_error"])).toBe(
      "@max-[22.5rem]:sr-only",
    );
  });

  test("hides the cost in a header of a phone when the launch ended in error", () => {
    expect(costHiddenClassOf("実装", ["ended_error"])).toBe(
      "@max-[23.5rem]:sr-only",
    );
  });

  test("needs a wider header for a long name", () => {
    expect(costHiddenClassOf(LONG_NAME, [])).toBe("@max-[22rem]:sr-only");
  });

  test("hides the cost in a header where the version turns long and does not fit", () => {
    expect(costHiddenClassOf(LONG_NAME, ["has_error"])).toBe(
      "@max-[27rem]:sr-only @min-md:@max-[32rem]:sr-only",
    );
  });

  test("hides the cost up to the width where the long version fits when the short one needs 28rem already", () => {
    expect(costHiddenClassOf(LONG_NAME, ["running", "has_error"])).toBe(
      "@max-[35rem]:sr-only",
    );
  });

  test("uses the widest step for a header that needs more than the table has", () => {
    expect(
      costHiddenClassOf(LONG_NAME.repeat(3), [
        "running",
        "has_error",
        "ended_error",
      ]),
    ).toBe("@max-[38rem]:sr-only");
  });

  test("counts a half width letter narrower than a full width one", () => {
    expect([
      costHiddenClassOf("PR", ["has_error"]),
      costHiddenClassOf("実装実装実装", ["has_error"]),
    ]).toEqual([
      "@max-[22rem]:sr-only",
      "@max-[26rem]:sr-only @min-md:@max-[31rem]:sr-only",
    ]);
  });
});
