import { describe, expect, test } from "bun:test";
import {
  changedFields,
  editDraftKey,
  parseEditDraft,
  serializeEditDraft,
  toSingleLine,
} from "@/client/features/work-items/lib/edit-form";

const SAVED = { title: "Title", description: "Body" };

describe("editDraftKey", () => {
  test("keys the draft by the item", () => {
    expect(editDraftKey("item-a")).toBe("work-item-edit-draft:item-a");
  });
});

describe("parseEditDraft", () => {
  test("reads a saved draft", () => {
    expect(
      parseEditDraft(JSON.stringify({ title: "New", description: "" })),
    ).toEqual({ title: "New", description: "" });
  });

  test.each([
    ["nothing saved", null],
    ["not JSON", "{"],
    [
      "unknown key",
      JSON.stringify({ title: "", description: "", kind: "bug" }),
    ],
    ["missing key", JSON.stringify({ title: "" })],
  ])("reads nothing from an unusable value (%s)", (_case, saved) => {
    expect(parseEditDraft(saved)).toBeUndefined();
  });
});

describe("changedFields", () => {
  test.each([
    ["title", { title: "New", description: "Body" }, { title: "New" }],
    [
      "description",
      { title: "Title", description: "New" },
      { description: "New" },
    ],
    [
      "both",
      { title: "New", description: "New" },
      { title: "New", description: "New" },
    ],
  ])("returns only the changed fields (%s)", (_case, values, expected) => {
    expect(changedFields(values, SAVED)).toEqual(expected);
  });

  test("returns undefined when nothing changed", () => {
    expect(changedFields(SAVED, SAVED)).toBeUndefined();
  });
});

describe("serializeEditDraft", () => {
  test("saves both fields of a changed input", () => {
    expect(
      serializeEditDraft({ title: "New", description: "Body" }, SAVED),
    ).toBe(JSON.stringify({ title: "New", description: "Body" }));
  });

  test("removes the draft when the input matches the saved values", () => {
    expect(serializeEditDraft(SAVED, SAVED)).toBeNull();
  });
});

describe("toSingleLine", () => {
  test.each([
    ["LF", "a\nb", "a b"],
    ["CRLF", "a\r\nb", "a b"],
    ["CR", "a\rb", "a b"],
  ])("turns a line break into a space (%s)", (_case, text, expected) => {
    expect(toSingleLine(text)).toBe(expected);
  });
});
