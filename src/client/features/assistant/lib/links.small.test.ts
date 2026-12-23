import { describe, expect, test } from "bun:test";

import { inAppHref } from "@/client/features/assistant/lib/links";

describe("inAppHref", () => {
  test.each([
    ["a docs page", "/docs/cli", "/docs/cli"],
    ["a heading of a page", "/docs/cli#入れる", "/docs/cli#入れる"],
    ["a file of the guide", "./cli.md", "/docs/cli"],
    ["a file with a heading", "./cli.md#入れる", "/docs/cli#入れる"],
    ["a work item", "/items/0a1b-2c", "/items/0a1b-2c"],
    ["a tab of a work item", "/items/0a1b/runs", "/items/0a1b/runs"],
  ])("keeps %s", (_case, href, expected) => {
    expect(inAppHref(href)).toBe(expected);
  });

  test.each([
    "https://example.com/docs/cli",
    "//example.com/docs/cli",
    "javascript:alert(1)",
    "/settings",
    "/docs/../settings",
    "/docs/cli?x=1",
    "docs/cli",
    "#入れる",
    "mailto:a@example.com",
  ])("refuses %s", (href) => {
    expect(inAppHref(href)).toBeUndefined();
  });
});
