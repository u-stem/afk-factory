import { describe, expect, test } from "bun:test";

import { isDocsPath, staysOnDocs } from "./docs-path";

describe("isDocsPath", () => {
  test.each([
    ["/docs", true],
    ["/docs/", true],
    ["/docs/cli", true],
    ["/docsx", false],
    ["/settings", false],
  ])("answers for %p", (path, expected) => {
    expect(isDocsPath(path)).toBe(expected);
  });
});

describe("staysOnDocs", () => {
  test.each([
    ["a page is open", "/docs/cli", "/docs/cli", true],
    ["another screen is open", "/settings", "/settings", false],
    ["a move to another screen is waiting", "/docs/cli", "/settings", false],
    ["nothing is open yet", undefined, "/docs/cli", false],
  ])("when %s", (_name, resolved, target, expected) => {
    expect(staysOnDocs(resolved, target)).toBe(expected);
  });
});
