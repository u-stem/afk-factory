import { describe, expect, test } from "bun:test";

import { defaultParseSearch } from "@tanstack/react-router";

import {
  parseScheduledChecksSearch,
  scheduledCheckTargetOf,
} from "@/client/lib/scheduled-checks-path";
import {
  SCHEDULED_CHECKS_PATH,
  scheduledCheckPath,
} from "@/shared/scheduled-check-path";

const PRODUCT_ID = "0192ce07-0000-7000-8000-000000000001";

describe("scheduledCheckPath", () => {
  test("opens the screen of the scheduled checks at one check", () => {
    expect(
      scheduledCheckPath({
        productId: PRODUCT_ID,
        repository: "acme/web",
        name: "audit",
      }),
    ).toBe(
      `${SCHEDULED_CHECKS_PATH}?product=${PRODUCT_ID}&repository=acme%2Fweb&name=%22audit%22`,
    );
  });

  // ルーターと同じ読み方で、元の名前に戻ることを確かめる。
  test.each([
    "依存の脆弱性",
    "123",
    "true",
    "null",
    "a b & c=d",
    'say "hi"',
    '{"a":1}',
    "100% #1 + 2",
  ])("gives the name back through the router (%s)", (name) => {
    const target = { productId: PRODUCT_ID, repository: "acme/web", name };
    const [, query] = scheduledCheckPath(target).split("?");

    expect(
      scheduledCheckTargetOf(
        parseScheduledChecksSearch(defaultParseSearch(`?${query}`)),
      ),
    ).toEqual(target);
  });
});

describe("scheduledCheckTargetOf", () => {
  test.each([
    ["nothing", {}],
    ["no name", { product: PRODUCT_ID, repository: "acme/web" }],
    ["no repository", { product: PRODUCT_ID, name: "audit" }],
    ["no product", { repository: "acme/web", name: "audit" }],
    [
      "a value that is not text",
      { product: PRODUCT_ID, repository: "acme/web", name: 123 },
    ],
    [
      "an empty value",
      { product: PRODUCT_ID, repository: "acme/web", name: "" },
    ],
  ])("points at no check with %s", (_case, search) => {
    expect(
      scheduledCheckTargetOf(parseScheduledChecksSearch(search)),
    ).toBeUndefined();
  });
});
