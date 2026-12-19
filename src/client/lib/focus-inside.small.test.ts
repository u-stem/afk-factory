import { describe, expect, test } from "bun:test";

import { isFocusInside } from "@/client/lib/focus-inside";

const group = { contains: (other: string | null) => other === "item" };

describe("isFocusInside", () => {
  test("is true when the focused element is inside the group", () => {
    expect(isFocusInside(group, "item")).toBe(true);
  });

  test("is false when the focused element is outside the group", () => {
    expect(isFocusInside(group, "outside")).toBe(false);
  });

  test("is false when nothing has the focus", () => {
    expect(isFocusInside(group, null)).toBe(false);
  });

  test("is false when the group is not known yet", () => {
    expect(isFocusInside(null, "item")).toBe(false);
  });

  test("is false once the focused item was removed and the body has the focus", () => {
    expect(isFocusInside(group, "body")).toBe(false);
  });
});
