import { describe, expect, test } from "bun:test";

import { isReadingDocs } from "./docs-path";

describe("isReadingDocs", () => {
  test.each([
    ["a page is shown", "/docs/$page", "success", true],
    ["the page does not exist", "/docs/$page", "notFound", false],
    ["another screen is shown", "/settings", "success", false],
  ])("when %s", (_name, routeId, status, expected) => {
    expect(
      isReadingDocs([
        { routeId: "__root__", status: "success" },
        { routeId, status },
      ]),
    ).toBe(expected);
  });
});
