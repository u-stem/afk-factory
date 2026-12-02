import { describe, expect, test } from "bun:test";
import { kindSaveFailureMessage } from "@/client/features/work-items/lib/kind-change";

describe("kindSaveFailureMessage", () => {
  test.each([
    [
      "network",
      "「Fix login」の種別を保存できませんでした。サーバーに接続できませんでした。",
    ],
    [
      "server",
      "「Fix login」の種別を保存できませんでした。サーバーでエラーが起きました。",
    ],
    [
      "invalid",
      "「Fix login」の種別を保存できませんでした。サーバーでエラーが起きました。",
    ],
    ["not_found", "「Fix login」は見つかりません。"],
  ] as const)("names the item and the reason (%s)", (reason, expected) => {
    expect(kindSaveFailureMessage(reason, "Fix login")).toBe(expected);
  });
});
