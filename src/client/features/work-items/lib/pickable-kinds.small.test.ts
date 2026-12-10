import { describe, expect, test } from "bun:test";

import {
  EDIT_KINDS,
  isEditKind,
  kindFieldMode,
} from "@/client/features/work-items/lib/pickable-kinds";

describe("EDIT_KINDS", () => {
  test("offers the kinds of work in order", () => {
    expect(EDIT_KINDS).toEqual(["feature", "bug", "chore"]);
  });

  test("does not offer the setup kind, which an item cannot be changed to", () => {
    expect(EDIT_KINDS).not.toContain("setup");
  });

  test("does not offer the investigation kind, which an item cannot be changed to", () => {
    expect(EDIT_KINDS).not.toContain("investigation");
  });
});

describe("isEditKind", () => {
  test.each([
    ["feature", true],
    ["bug", true],
    ["chore", true],
    ["setup", false],
    ["investigation", false],
    ["other", false],
  ])("answers for %s", (kind, expected) => {
    expect(isEditKind(kind)).toBe(expected);
  });
});

describe("kindFieldMode", () => {
  test.each(["feature", "bug", "chore"] as const)(
    "lets the person choose the kind of a %s item",
    (kind) => {
      expect(kindFieldMode(kind)).toBe("choose");
    },
  );

  test.each(["setup", "investigation"] as const)(
    "shows the kind of a %s item as a fixed value",
    (kind) => {
      expect(kindFieldMode(kind)).toBe("fixed");
    },
  );
});
