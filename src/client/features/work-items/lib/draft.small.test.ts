import { describe, expect, test } from "bun:test";

import { createEmptyForm } from "@/client/features/work-items/lib/add-form";
import {
  type DraftRead,
  draftToReturn,
  parseDraft,
  resolveOnOpen,
  serializeDraft,
} from "@/client/features/work-items/lib/draft";

function draftOf(value: unknown): string {
  return JSON.stringify(value);
}

const SAVED = {
  title: "Title",
  kind: "bug",
  description: "Body",
};

const { title: _title, ...withoutTitle } = SAVED;
const { kind: _kind, ...withoutKind } = SAVED;

describe("parseDraft", () => {
  test("restores the saved input", () => {
    expect(parseDraft(draftOf(SAVED))).toEqual({
      title: "Title",
      kind: "bug",
      description: "Body",
    });
  });

  test.each([
    ["nothing saved", null],
    ["broken JSON", "{"],
    ["missing field", draftOf(withoutTitle)],
    ["missing kind", draftOf(withoutKind)],
    ["not an object", draftOf("text")],
    ["unknown field", draftOf({ ...SAVED, priority: "high" })],
  ])("finds no draft (%s)", (_case, saved) => {
    expect(parseDraft(saved)).toBeUndefined();
  });

  test("falls back to the default kind for an unknown kind", () => {
    expect(parseDraft(draftOf({ ...SAVED, kind: "task" }))?.kind).toBe(
      "feature",
    );
  });
});

describe("serializeDraft", () => {
  test("saves the title, kind and description", () => {
    const values = { ...createEmptyForm(), title: "Title" };
    expect(serializeDraft(values)).toBe(
      draftOf({ title: "Title", kind: "feature", description: "" }),
    );
  });

  test("saves nothing for a blank form", () => {
    expect(serializeDraft(createEmptyForm())).toBeNull();
  });
});

describe("resolveOnOpen", () => {
  const typed = { ...createEmptyForm(), title: "typed" };
  const other = { ...createEmptyForm(), title: "other tab" };
  const blank = createEmptyForm();

  test.each<[string, DraftRead, typeof typed, string]>([
    ["differing draft", { kind: "draft", values: other }, typed, "other tab"],
    ["same draft", { kind: "draft", values: typed }, typed, "typed"],
    ["none with typed input", { kind: "none" }, typed, ""],
    ["none with blank input", { kind: "none" }, blank, ""],
    ["unavailable with typed input", { kind: "unavailable" }, typed, "typed"],
  ])("shows the expected title (%s)", (_name, read, current, expected) => {
    expect(resolveOnOpen(read, current).title).toBe(expected);
  });

  test("keeps the same object when the draft matches", () => {
    const same = { ...typed };
    expect(resolveOnOpen({ kind: "draft", values: same }, typed)).toBe(typed);
  });

  test("keeps the same object when storage is unavailable", () => {
    expect(resolveOnOpen({ kind: "unavailable" }, typed)).toBe(typed);
  });

  test("keeps the same object when no draft exists and the input is blank", () => {
    expect(resolveOnOpen({ kind: "none" }, blank)).toBe(blank);
  });

  test("replaces typed input with an empty form when no draft exists", () => {
    expect(resolveOnOpen({ kind: "none" }, typed)).toEqual(createEmptyForm());
  });
});

describe("draftToReturn", () => {
  test.each([
    ["returns the taken draft when none is stored", "taken", null, "taken"],
    ["keeps a draft stored since", "taken", "since", null],
    ["returns nothing when nothing was taken", null, null, null],
  ])("%s", (_case, taken, current, expected) => {
    expect(draftToReturn(taken, current)).toBe(expected);
  });
});
