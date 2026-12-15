import { describe, expect, test } from "bun:test";

import { focusPatternField } from "@/client/features/work-items/lib/pattern-focus";

// 呼ばれた順に、何にフォーカスを移したかを記録する偽の要素。
function fakes() {
  const focused: string[] = [];
  const checkbox = { focus: () => focused.push("checkbox") };
  return { focused, checkbox };
}

describe("focusPatternField", () => {
  test("moves the focus to the first checkbox of the group", () => {
    const { focused, checkbox } = fakes();

    focusPatternField({
      querySelector: () => checkbox,
      focus: () => focused.push("group"),
    });

    expect(focused).toEqual(["checkbox"]);
  });

  test("asks for a checkbox", () => {
    const asked: string[] = [];

    focusPatternField({
      querySelector: (selector) => {
        asked.push(selector);
        return null;
      },
      focus: () => {},
    });

    expect(asked).toEqual(['[role="checkbox"]']);
  });

  test("moves the focus to the group when it holds no checkbox", () => {
    const { focused } = fakes();

    focusPatternField({
      querySelector: () => null,
      focus: () => focused.push("group"),
    });

    expect(focused).toEqual(["group"]);
  });

  test("does nothing when the group is not drawn", () => {
    expect(() => focusPatternField(null)).not.toThrow();
  });
});
