import { describe, expect, test } from "bun:test";
import {
  createEmptyForm,
  MAX_CRITERIA_ROWS,
} from "@/client/features/work-items/hooks/add-form";
import {
  parseDraft,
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
