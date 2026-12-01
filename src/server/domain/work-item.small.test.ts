import { describe, expect, test } from "bun:test";
import type { FieldError } from "@/server/domain/validation";
import {
  createWorkItem,
  restoreWorkItem,
  restoreWorkItemSummary,
} from "@/server/domain/work-item";

const ITEM_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";
const CRITERION_ID = "0192ce07-8c4f-7d67-805f-0f71581b5622";
const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");

type Input = Parameters<typeof createWorkItem>[0];

function input(overrides: Partial<Input> = {}): Input {
  return {
    id: ITEM_ID,
    title: "Add a work item",
    kind: "feature",
    description: "",
    createdAt: CREATED_AT,
    acceptanceCriteria: [{ id: CRITERION_ID, text: "It is listed" }],
    ...overrides,
  };
}

function criteria(...texts: string[]) {
  return texts.map((text, index) => ({ id: `criterion-${index}`, text }));
}

describe("createWorkItem", () => {
  test("creates a todo item with numbered criteria", () => {
    const result = createWorkItem(input());

    expect(result).toEqual({
      ok: true,
      value: {
        id: ITEM_ID,
        title: "Add a work item",
        kind: "feature",
        description: "",
        status: "todo",
        createdAt: CREATED_AT,
        acceptanceCriteria: [
          { id: CRITERION_ID, text: "It is listed", position: 0 },
        ],
      },
    });
  });

  test("trims the title", () => {
    const result = createWorkItem(input({ title: "  Title  " }));

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ title: "Title" }),
    });
  });

  test("trims each criterion", () => {
    const result = createWorkItem(
      input({ acceptanceCriteria: criteria("  A  ") }),
    );

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({
        acceptanceCriteria: [{ id: "criterion-0", text: "A", position: 0 }],
      }),
    });
  });

  test("keeps the description as written", () => {
    const result = createWorkItem(input({ description: "  Line 1\n" }));

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ description: "  Line 1\n" }),
    });
  });

  test.each(["feature", "bug", "chore"])(
    "accepts a known kind (%s)",
    (kind) => {
      const result = createWorkItem(input({ kind }));

      expect(result.ok).toBe(true);
    },
  );

  test.each<[string, Partial<Input>]>([
    ["title at the limit", { title: "a".repeat(200) }],
    ["title of combined emoji at the limit", { title: "👨‍👩‍👧‍👦".repeat(200) }],
    ["description at the limit", { description: "a".repeat(10_000) }],
    ["empty description", { description: "" }],
    [
      "criterion at the limit",
      { acceptanceCriteria: criteria("a".repeat(500)) },
    ],
    ["no criteria", { acceptanceCriteria: [] }],
  ])("accepts values within the limits (%s)", (_case, overrides) => {
    const result = createWorkItem(input(overrides));

    expect(result.ok).toBe(true);
  });

  test.each<[string, Partial<Input>, FieldError[]]>([
    ["empty title", { title: "" }, [{ field: "title", code: "required" }]],
    ["blank title", { title: "   " }, [{ field: "title", code: "required" }]],
    [
      "title over the limit",
      { title: "a".repeat(201) },
      [{ field: "title", code: "too_long", max: 200 }],
    ],
    [
      "unknown kind",
      { kind: "epic" },
      [{ field: "kind", code: "invalid_value" }],
    ],
    [
      "description over the limit",
      { description: "a".repeat(10_001) },
      [{ field: "description", code: "too_long", max: 10_000 }],
    ],
    [
      "blank criterion",
      { acceptanceCriteria: criteria("A", " ") },
      [{ field: "acceptanceCriteria.1", code: "required" }],
    ],
    [
      "criterion over the limit",
      { acceptanceCriteria: criteria("a".repeat(501)) },
      [{ field: "acceptanceCriteria.0", code: "too_long", max: 500 }],
    ],
  ])("rejects a value against the rules (%s)", (_case, overrides, errors) => {
    const result = createWorkItem(input(overrides));

    expect(result).toEqual({ ok: false, errors });
  });

  test("reports every broken rule at once", () => {
    const result = createWorkItem(
      input({ title: "", kind: "epic", acceptanceCriteria: criteria("") }),
    );

    expect(result).toEqual({
      ok: false,
      errors: [
        { field: "title", code: "required" },
        { field: "kind", code: "invalid_value" },
        { field: "acceptanceCriteria.0", code: "required" },
      ],
    });
  });
});

const STORED = {
  id: ITEM_ID,
  title: "a".repeat(300),
  kind: "bug",
  description: "",
  position: 3,
  status: "todo",
  createdAt: CREATED_AT,
  acceptanceCriteria: [{ id: CRITERION_ID, text: "It is listed", position: 0 }],
};

describe("restoreWorkItem", () => {
  test("restores a stored row without checking the limits", () => {
    const result = restoreWorkItem(STORED);

    expect(result).toEqual({
      ok: true,
      value: { ...STORED, kind: "bug", status: "todo" },
    });
  });

  test.each<[string, Partial<typeof STORED>, string]>([
    ["unknown kind", { kind: "epic" }, "kind"],
    ["unknown status", { status: "doing" }, "status"],
    ["invalid date", { createdAt: new Date(Number.NaN) }, "createdAt"],
  ])("rejects a broken stored value (%s)", (_case, overrides, field) => {
    const result = restoreWorkItem({ ...STORED, ...overrides });

    expect(result).toEqual({
      ok: false,
      errors: [{ field, code: "invalid_value" }],
    });
  });
});

describe("restoreWorkItemSummary", () => {
  test("restores a stored summary row", () => {
    const summary = {
      id: ITEM_ID,
      title: "Title",
      kind: "chore",
      position: 0,
      status: "todo",
      createdAt: CREATED_AT,
      acceptanceCriterionCount: 2,
    };

    const result = restoreWorkItemSummary(summary);

    expect(result).toEqual({
      ok: true,
      value: { ...summary, kind: "chore", status: "todo" },
    });
  });
});
