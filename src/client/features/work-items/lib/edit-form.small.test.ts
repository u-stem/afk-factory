import { describe, expect, test } from "bun:test";
import {
  changedFields,
  editDraftKey,
  parseEditDraft,
  serializeEditDraft,
} from "@/client/features/work-items/lib/edit-form";

const SAVED = { title: "Title", kind: "feature", description: "Body" } as const;

describe("editDraftKey", () => {
  test("keys the draft by the item", () => {
    expect(editDraftKey("item-a")).toBe("work-item-edit-draft:item-a");
  });
});

describe("parseEditDraft", () => {
  test("reads a saved draft", () => {
    expect(
      parseEditDraft(
        JSON.stringify({ title: "New", kind: "bug", description: "" }),
        "feature",
      ),
    ).toEqual({ title: "New", kind: "bug", description: "" });
  });

  test("falls back to the saved kind for an unknown kind", () => {
    expect(
      parseEditDraft(
        JSON.stringify({ title: "New", kind: "epic", description: "" }),
        "chore",
      ),
    ).toEqual({ title: "New", kind: "chore", description: "" });
  });

  test.each([
    ["nothing saved", null],
    ["not JSON", "{"],
    [
      "unknown key",
      JSON.stringify({ title: "", kind: "bug", description: "", extra: 1 }),
    ],
    ["missing key", JSON.stringify({ title: "", description: "" })],
  ])("reads nothing from an unusable value (%s)", (_case, saved) => {
    expect(parseEditDraft(saved, "feature")).toBeUndefined();
  });
});

describe("changedFields", () => {
  test.each([
    ["title", { ...SAVED, title: "New" }, { title: "New" }],
    ["kind", { ...SAVED, kind: "bug" }, { kind: "bug" }],
    ["description", { ...SAVED, description: "New" }, { description: "New" }],
    ["whitespace only", { ...SAVED, title: "Title " }, { title: "Title " }],
  ] as const)(
    "returns only the changed fields (%s)",
    (_case, values, expected) => {
      expect(changedFields(values, SAVED)).toEqual(expected);
    },
  );

  test("returns undefined when nothing changed", () => {
    expect(changedFields(SAVED, SAVED)).toBeUndefined();
  });
});

describe("serializeEditDraft", () => {
  test("saves every field of a changed input", () => {
    expect(serializeEditDraft({ ...SAVED, kind: "bug" }, SAVED)).toBe(
      JSON.stringify({ title: "Title", kind: "bug", description: "Body" }),
    );
  });

  test("removes the draft when the input matches the saved values", () => {
    expect(serializeEditDraft(SAVED, SAVED)).toBeNull();
  });
});
