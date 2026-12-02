import { describe, expect, test } from "bun:test";

import {
  classifyHref,
  type LinkKind,
  toSafeHref,
} from "@/client/features/work-items/lib/markdown-links";

describe("toSafeHref", () => {
  test.each([
    ["https url", "https://example.com/a"],
    ["http url", "http://example.com"],
    ["root relative", "/items/1"],
    ["fragment", "#top"],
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
    ["relative path", "notes/a"],
    ["query only", "?q=1"],
    ["tab inside scheme", "java\tscript:alert(1)"],
    ["tab in protocol relative", "/\t//evil.test"],
    ["tab after the first slash", "/\t/evil.test"],
  ])("drops an unsafe url (%s)", (_name, url) => {
    expect(toSafeHref(url)).toBeUndefined();
  });
});

describe("classifyHref", () => {
  test.each<[string, string, LinkKind]>([
    ["root relative", "/items/1", "internal"],
    ["fragment", "#top", "fragment"],
    ["api path", "/api/work-items", "server"],
    ["api root", "/api", "server"],
    ["api with a query", "/api?x=1", "server"],
    ["api through dot segments", "/a/../api/x", "server"],
    ["path that only starts with api", "/apix/1", "internal"],
    ["percent-encoded api", "/%61pi/x", "internal"],
    ["upper case api", "/API/x", "internal"],
    ["tab inside api", "/\tapi/x", "server"],
    ["unresolvable path", "//[", "external"],
    ["https url", "https://example.com", "external"],
    ["http url", "http://example.com/a", "external"],
  ])("tells where a link goes (%s)", (_name, href, kind) => {
    expect(classifyHref(href)).toBe(kind);
  });
});
