import { describe, expect, test } from "bun:test";

import { reopenCutFence } from "@/client/lib/cut-fence";

describe("reopenCutFence", () => {
  test("leaves a text without a fence as it is", () => {
    expect(reopenCutFence("a\n\nb")).toBe("a\n\nb");
  });

  test("leaves a text whose fences are closed as it is", () => {
    const text = "a\n```ts\nb\n```\nc";

    expect(reopenCutFence(text)).toBe(text);
  });

  test("leaves a text that ends inside a fence with a language as it is", () => {
    const text = "a\n```ts\nb";

    expect(reopenCutFence(text)).toBe(text);
  });

  test("opens a fence before the code whose head was cut", () => {
    expect(reopenCutFence("tail of code\n```\nafter")).toBe(
      "```\ntail of code\n```\nafter",
    );
  });

  test("opens a fence of the same kind as the one that closes it", () => {
    expect(reopenCutFence("tail\n~~~\nafter")).toBe("~~~\ntail\n~~~\nafter");
  });

  test("opens a fence as long as the one that closes it", () => {
    expect(reopenCutFence("tail\n````\nafter")).toBe("````\ntail\n````\nafter");
  });

  test("skips the fence of another kind inside the cut block", () => {
    expect(reopenCutFence("x\n```\ny\n```\n~~~\nafter")).toBe(
      "~~~\nx\n```\ny\n```\n~~~\nafter",
    );
  });

  test("does not count a line that opens with inline code", () => {
    const text = "text\n```x``` more\nafter";

    expect(reopenCutFence(text)).toBe(text);
  });

  test("counts a fence that is indented in a list item", () => {
    expect(reopenCutFence("  code\n  ```\n- next")).toBe(
      "```\n  code\n  ```\n- next",
    );
  });

  test("leaves an empty text as it is", () => {
    expect(reopenCutFence("")).toBe("");
  });
});
