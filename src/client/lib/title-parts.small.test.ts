import { describe, expect, test } from "bun:test";

import { titleParts, titleText } from "@/client/lib/title-parts";

describe("titleParts", () => {
  test("keeps a title without code as one plain part", () => {
    expect(titleParts("送料の計算")).toEqual([
      { text: "送料の計算", code: false },
    ]);
  });

  test("sets the text between backticks as a name", () => {
    expect(titleParts("前方に `%` を付けている")).toEqual([
      { text: "前方に ", code: false },
      { text: "%", code: true },
      { text: " を付けている", code: false },
    ]);
  });

  test("handles code at both ends", () => {
    expect(titleParts("`a` と `b`")).toEqual([
      { text: "a", code: true },
      { text: " と ", code: false },
      { text: "b", code: true },
    ]);
  });

  test("keeps a lone backtick as text", () => {
    expect(titleParts("a ` b")).toEqual([{ text: "a ` b", code: false }]);
  });

  test("keeps empty backticks as text", () => {
    expect(titleParts("a `` b")).toEqual([{ text: "a `` b", code: false }]);
  });
});

describe("titleText", () => {
  test("drops the backticks around every name", () => {
    expect(titleText("`a.ts` が `null` を返す")).toBe("a.ts が null を返す");
  });

  test("keeps a title without code as it is", () => {
    expect(titleText("送料の計算")).toBe("送料の計算");
  });

  test("keeps a backtick that encloses nothing", () => {
    expect(titleText("a ` b")).toBe("a ` b");
  });
});
