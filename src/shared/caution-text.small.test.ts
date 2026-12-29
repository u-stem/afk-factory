import { describe, expect, test } from "bun:test";

import { cautionLine } from "@/shared/caution-text";

describe("cautionLine", () => {
  test("joins the names of the changes that need caution", () => {
    expect(
      cautionLine([{ label: "マイグレーション" }, { label: "依存" }]),
    ).toBe("注意が必要な変更: マイグレーション、依存");
  });

  test("is nothing when no change needs caution", () => {
    expect(cautionLine([])).toBeUndefined();
  });
});
