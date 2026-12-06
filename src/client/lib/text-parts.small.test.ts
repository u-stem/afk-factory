import { describe, expect, test } from "bun:test";

import { splitCodeSpans, type TextPart } from "@/client/lib/text-parts";

describe("splitCodeSpans", () => {
  test.each<[string, readonly TextPart[]]>([
    ["ただの文", [{ text: "ただの文", code: false }]],
    [
      "`a.b` の形が違います",
      [
        { text: "a.b", code: true },
        { text: " の形が違います", code: false },
      ],
    ],
    [
      "前 `a` 中 `b` 後",
      [
        { text: "前 ", code: false },
        { text: "a", code: true },
        { text: " 中 ", code: false },
        { text: "b", code: true },
        { text: " 後", code: false },
      ],
    ],
    ["", []],
  ])("%p を片に分ける", (text, expected) => {
    expect(splitCodeSpans(text)).toEqual(expected);
  });
});
