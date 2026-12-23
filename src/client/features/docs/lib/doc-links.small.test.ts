import { describe, expect, test } from "bun:test";

import { toDocHref } from "./doc-links";

describe("toDocHref", () => {
  test.each([
    ["./cli.md", "/docs/cli"],
    ["./cli.md#入れ方", "/docs/cli#入れ方"],
    [
      "./cli.md#%E5%85%A5%E3%82%8C%E6%96%B9",
      "/docs/cli#%E5%85%A5%E3%82%8C%E6%96%B9",
    ],
    ["#入れ方", "#入れ方"],
    ["https://cli.github.com/", "https://cli.github.com/"],
  ])("turns %p into %p", (href, expected) => {
    expect(toDocHref(href)).toBe(expected);
  });

  test.each([
    ["../factory/pipeline.md"],
    ["javascript:alert(1)"],
    ["http://example.com/"],
    ["./notes.txt"],
  ])("drops %p", (href) => {
    expect(toDocHref(href)).toBeUndefined();
  });
});
