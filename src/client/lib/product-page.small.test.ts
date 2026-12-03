import { describe, expect, test } from "bun:test";

import { productPageId } from "@/client/lib/product-page";

describe("productPageId", () => {
  test.each([
    ["not a product page", undefined, [{ id: "a" }, { id: "b" }], undefined],
    ["id is in the list", "b", [{ id: "a" }, { id: "b" }], "b"],
    [
      "id is not in the list (deleted or unknown)",
      "c",
      [{ id: "a" }],
      undefined,
    ],
    ["list is empty (failed to load)", "a", [], undefined],
  ])(
    "returns the live product's id only (%s)",
    (_case, matchedId, products, expected) => {
      const id = productPageId(matchedId, products);

      expect(id).toBe(expected);
    },
  );
});
