import { describe, expect, test } from "bun:test";
import { toSafeHref } from "@/client/features/work-items/hooks/markdown-links";

describe("toSafeHref", () => {
  test.each([
    ["https url", "https://example.com/a"],
    ["http url", "http://example.com"],
    ["root relative", "/items/1"],
    ["fragment", "#top"],
    ["relative", "notes/a"],
    ["query", "?q=1"],
  ])("keeps a safe url (%s)", (_name, url) => {
    expect(toSafeHref(url)).toBe(url);
  });

  test.each([
    ["javascript", "javascript:alert(1)"],
    ["upper case javascript", "JAVASCRIPT:alert(1)"],
    ["leading space", " javascript:alert(1)"],
    ["mailto", "mailto:a@example.com"],
    ["data", "data:text/html,x"],
    ["protocol relative", "//evil.test/x"],
    ["backslash", "/\\evil.test"],
    ["broken host", "//["],
    ["tab inside scheme", "java\tscript:alert(1)"],
    ["tab in protocol relative", "/\t//evil.test"],
    ["tab after the first slash", "/\t/evil.test"],
  ])("drops an unsafe url (%s)", (_name, url) => {
    expect(toSafeHref(url)).toBeUndefined();
  });
});
