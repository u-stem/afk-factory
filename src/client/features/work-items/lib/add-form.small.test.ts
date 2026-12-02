import { describe, expect, test } from "bun:test";

import {
  addedMessage,
  type AddFormValues,
  createEmptyForm,
  isBlankForm,
} from "@/client/features/work-items/lib/add-form";

function formWith(overrides: Partial<AddFormValues>): AddFormValues {
  return { ...createEmptyForm(), ...overrides };
}

describe("createEmptyForm", () => {
  test("starts empty with the feature kind", () => {
    expect(createEmptyForm()).toEqual({
      title: "",
      kind: "feature",
      description: "",
    });
  });
});

describe("isBlankForm", () => {
  test.each<[string, AddFormValues, boolean]>([
    ["empty", createEmptyForm(), true],
    ["title", formWith({ title: "a" }), false],
    ["description", formWith({ description: "a" }), false],
    ["kind only", formWith({ kind: "bug" }), true],
  ])("judges whether anything is written (%s)", (_case, values, expected) => {
    expect(isBlankForm(values)).toBe(expected);
  });
});

describe("addedMessage", () => {
  test("quotes the title in the added message", () => {
    expect(addedMessage("Reset password")).toBe(
      "「Reset password」を追加しました",
    );
  });
});
