import { describe, expect, test } from "bun:test";

import {
  deletedMessage,
  restoreFailureMessage,
} from "@/client/features/work-items/lib/deletion";

describe("deletedMessage", () => {
  test("names the deleted item", () => {
    expect(deletedMessage("Fix the bug")).toBe("「Fix the bug」を削除しました");
  });
});

describe("restoreFailureMessage", () => {
  test.each([
    ["not_found", "この項目は見つかりません。"],
    ["network", "元に戻せませんでした。もう一度お試しください。"],
    ["server", "元に戻せませんでした。もう一度お試しください。"],
  ] as const)("explains the failure (%s)", (reason, expected) => {
    expect(restoreFailureMessage(reason)).toBe(expected);
  });
});
