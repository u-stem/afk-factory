import { describe, expect, test } from "bun:test";
import {
  createEmptyForm,
  MAX_CRITERIA_ROWS,
} from "@/client/features/work-items/hooks/add-form";
import {
  type DraftRead,
  parseDraft,
  resolveOnOpen,
  serializeDraft,
} from "@/client/features/work-items/hooks/draft";

function sequentialIds(): () => string {
  let next = 0;
  return () => `r${next++}`;
}

function draftOf(value: unknown): string {
  return JSON.stringify(value);
}

const SAVED = {
  title: "Title",
  kind: "bug",
  description: "Body",
  acceptanceCriteria: ["first", "second"],
};

const { title: _title, ...withoutTitle } = SAVED;

describe("parseDraft", () => {
  test("restores the saved input with new row IDs", () => {
    expect(parseDraft(draftOf(SAVED), sequentialIds())).toEqual({
      title: "Title",
      kind: "bug",
      description: "Body",
      rows: [
        { id: "r0", text: "first" },
        { id: "r1", text: "second" },
      ],
    });
  });

  test.each([
    ["nothing saved", null],
    ["broken JSON", "{"],
    ["missing field", draftOf(withoutTitle)],
    ["not an object", draftOf("text")],
  ])("finds no draft (%s)", (_case, saved) => {
    expect(parseDraft(saved, sequentialIds())).toBeUndefined();
  });

  test("falls back to the default kind for an unknown kind", () => {
    expect(
      parseDraft(draftOf({ ...SAVED, kind: "task" }), sequentialIds())?.kind,
    ).toBe("feature");
  });

  test("restores one empty row when no criteria were saved", () => {
    expect(
      parseDraft(draftOf({ ...SAVED, acceptanceCriteria: [] }), sequentialIds())
        ?.rows,
    ).toEqual([{ id: "r0", text: "" }]);
  });

  test("keeps rows up to the limit", () => {
    const acceptanceCriteria = Array.from(
      { length: MAX_CRITERIA_ROWS + 1 },
      () => "x",
    );
    expect(
      parseDraft(draftOf({ ...SAVED, acceptanceCriteria }), sequentialIds())
        ?.rows.length,
    ).toBe(MAX_CRITERIA_ROWS);
  });
});

describe("serializeDraft", () => {
  test("saves the input without row IDs", () => {
    const values = {
      ...createEmptyForm("r0"),
      title: "Title",
      rows: [{ id: "r0", text: "first" }],
    };
    expect(serializeDraft(values)).toBe(
      draftOf({
        title: "Title",
        kind: "feature",
        description: "",
        acceptanceCriteria: ["first"],
      }),
    );
  });

  test("saves nothing for a blank form", () => {
    expect(serializeDraft(createEmptyForm("r0"))).toBeNull();
  });
});

describe("resolveOnOpen", () => {
  const typed = { ...createEmptyForm("a"), title: "typed" };
  const other = { ...createEmptyForm("b"), title: "other tab" };
  const blank = createEmptyForm("c");

  test.each<[string, DraftRead, typeof typed, string]>([
    ["differing draft", { kind: "draft", values: other }, typed, "other tab"],
    ["same draft", { kind: "draft", values: typed }, typed, "typed"],
    ["none with typed input", { kind: "none" }, typed, ""],
    ["none with blank input", { kind: "none" }, blank, ""],
    ["unavailable with typed input", { kind: "unavailable" }, typed, "typed"],
  ])("shows the expected title (%s)", (_name, read, current, expected) => {
    expect(resolveOnOpen(read, current, () => "new").title).toBe(expected);
  });

  test("keeps the same object when the draft matches", () => {
    const same = { ...typed, rows: [{ id: "z", text: "" }] };
    expect(
      resolveOnOpen({ kind: "draft", values: same }, typed, () => "new"),
    ).toBe(typed);
  });

  test("keeps the same object when storage is unavailable", () => {
    expect(resolveOnOpen({ kind: "unavailable" }, typed, () => "new")).toBe(
      typed,
    );
  });

  test("replaces typed input with an empty form when no draft exists", () => {
    expect(resolveOnOpen({ kind: "none" }, typed, () => "new").rows).toEqual([
      { id: "new", text: "" },
    ]);
  });
});
