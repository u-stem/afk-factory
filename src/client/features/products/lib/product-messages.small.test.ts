import { describe, expect, test } from "bun:test";

import {
  canRetryProductRestore,
  productDeletedMessage,
  productRestoreFailureMessage,
} from "@/client/features/products/lib/product-messages";

describe("productDeletedMessage", () => {
  test("quotes the name", () => {
    const message = productDeletedMessage("ブログ");

    expect(message).toBe("「ブログ」を削除しました");
  });
});

describe("productRestoreFailureMessage", () => {
  test.each([
    ["name_taken", "同じ名前のプロダクトがあるため戻せません。"],
    ["not_found", "このプロダクトは見つかりません。"],
    ["network", "元に戻せませんでした。もう一度お試しください。"],
    ["server", "元に戻せませんでした。もう一度お試しください。"],
  ] as const)("describes the failure (%s)", (reason, expected) => {
    const message = productRestoreFailureMessage(reason);

    expect(message).toBe(expected);
  });
});

describe("canRetryProductRestore", () => {
  test.each(["network", "server"] as const)(
    "offers a retry for a failure that may pass next time (%s)",
    (reason) => {
      const retry = canRetryProductRestore(reason);

      expect(retry).toBe(true);
    },
  );

  test.each(["name_taken", "not_found"] as const)(
    "offers no retry for a failure that repeats (%s)",
    (reason) => {
      const retry = canRetryProductRestore(reason);

      expect(retry).toBe(false);
    },
  );
});
