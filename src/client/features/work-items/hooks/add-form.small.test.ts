import { describe, expect, test } from "bun:test";
import {
  type AddFormValues,
  buildAddRequest,
  canAddRow,
  type CriterionRow,
  createEmptyForm,
  insertRowAfter,
  isBlankForm,
  MAX_CRITERIA_ROWS,
  removeRow,
} from "@/client/features/work-items/hooks/add-form";

function rowsOf(...texts: string[]): CriterionRow[] {
  return texts.map((text, index) => ({ id: `r${index}`, text }));
}

function formWith(overrides: Partial<AddFormValues>): AddFormValues {
  return { ...createEmptyForm("r0"), ...overrides };
}

const FULL_ROWS = rowsOf(
  ...Array.from({ length: MAX_CRITERIA_ROWS }, () => "x"),
);

describe("createEmptyForm", () => {
  test("starts with one empty row and the feature kind", () => {
    expect(createEmptyForm("r0")).toEqual({
      title: "",
      kind: "feature",
      description: "",
      rows: [{ id: "r0", text: "" }],
    });
  });
});

describe("isBlankForm", () => {
  test("treats a new form as blank", () => {
    expect(isBlankForm(createEmptyForm("r0"))).toBe(true);
  });

  test("ignores the kind", () => {
    expect(isBlankForm(formWith({ kind: "bug" }))).toBe(true);
  });

  test.each([
    ["title", formWith({ title: "a" })],
    ["description", formWith({ description: "a" })],
    ["criterion", formWith({ rows: rowsOf("", "a") })],
  ])("notices written text (%s)", (_case, values) => {
    expect(isBlankForm(values)).toBe(false);
  });
});

describe("canAddRow", () => {
  test("allows rows below the limit", () => {
    expect(canAddRow(rowsOf("a"))).toBe(true);
  });

  test("refuses rows at the limit", () => {
    expect(canAddRow(FULL_ROWS)).toBe(false);
  });
});

describe("insertRowAfter", () => {
  test("inserts an empty row below the given row", () => {
    expect(insertRowAfter(rowsOf("a", "b"), 0, "new")).toEqual([
      { id: "r0", text: "a" },
      { id: "new", text: "" },
      { id: "r1", text: "b" },
    ]);
  });

  test("keeps the rows at the limit", () => {
    expect(insertRowAfter(FULL_ROWS, 0, "new")).toBe(FULL_ROWS);
  });
});

describe("removeRow", () => {
  test("removes the row", () => {
    expect(removeRow(rowsOf("a", "b", "c"), 1).rows).toEqual([
      { id: "r0", text: "a" },
      { id: "r2", text: "c" },
    ]);
  });

  test("focuses the previous row", () => {
    expect(removeRow(rowsOf("a", "b", "c"), 1).focusRowId).toBe("r0");
  });

  test("focuses the next row when the first row goes", () => {
    expect(removeRow(rowsOf("a", "b"), 0).focusRowId).toBe("r1");
  });

  test("keeps the only row", () => {
    const rows = rowsOf("a");
    expect(removeRow(rows, 0)).toEqual({ rows, focusRowId: undefined });
  });
});

describe("buildAddRequest", () => {
  const values = formWith({
    title: " Title ",
    kind: "chore",
    description: "Body",
    rows: rowsOf("first", "", "  ", "second"),
  });

  test("sends the fields as written and drops blank rows", () => {
    expect(buildAddRequest(values).body).toEqual({
      title: " Title ",
      kind: "chore",
      description: "Body",
      acceptanceCriteria: ["first", "second"],
    });
  });

  test("maps each sent position to its row", () => {
    expect(buildAddRequest(values).sentRowIds).toEqual(["r0", "r3"]);
  });
});
