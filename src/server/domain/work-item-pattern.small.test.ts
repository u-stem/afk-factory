import { describe, expect, test } from "bun:test";

import type { FlowPattern } from "@/server/domain/flow-pattern";
import {
  applyWorkItemChanges,
  createWorkItem,
  locksPattern,
  restoreWorkItem,
  validateWorkItemChanges,
  validateWorkItemInput,
  type WorkItem,
  type WorkItemKind,
  type WorkItemStatus,
} from "@/server/domain/work-item";

const AT = new Date("2026-12-01T00:00:00.000Z");
const noProducts = () => undefined;

function input(overrides: Record<string, unknown> = {}) {
  return {
    title: "Add a work item",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    ...overrides,
  };
}

function item(
  overrides: Partial<WorkItem> & {
    readonly canceledMidRun?: boolean;
    readonly entry?: "human" | "mcp";
  } = {},
) {
  return {
    canceledMidRun: false,
    id: "item-1",
    source: "ui",
    number: 1,
    title: "Title",
    kind: "feature",
    description: "Body",
    productId: null,
    effectiveProductId: null,
    repository: null,
    position: 0,
    status: "todo",
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  } satisfies WorkItem & { readonly canceledMidRun: boolean };
}

describe("validateWorkItemInput and the pattern", () => {
  test("keeps no pattern when none is sent", () => {
    const result = validateWorkItemInput(input(), noProducts);

    expect(result.ok && result.value.pattern).toBeNull();
  });

  test("keeps the pattern that starts with a design", () => {
    const result = validateWorkItemInput(
      input({ pattern: "design_first" }),
      noProducts,
    );

    expect(result.ok && result.value.pattern).toBe("design_first");
  });

  test("keeps no pattern when the default pattern of the kind is chosen", () => {
    const result = validateWorkItemInput(
      input({ pattern: "implementation" }),
      noProducts,
    );

    expect(result.ok && result.value.pattern).toBeNull();
  });

  test.each<[string, string]>([
    ["feature", "setup"],
    ["feature", "toString"],
    ["investigation", "design_first"],
    ["setup", "design_first"],
  ])("rejects the pattern for the kind (%s, %s)", (kind, pattern) => {
    expect(validateWorkItemInput(input({ kind, pattern }), noProducts)).toEqual(
      { ok: false, errors: [{ field: "pattern", code: "invalid_value" }] },
    );
  });
});

describe("validateWorkItemChanges and the pattern", () => {
  test("changes the pattern of a waiting item", () => {
    expect(
      validateWorkItemChanges({ pattern: "design_first" }, item(), noProducts),
    ).toEqual({ ok: true, value: { pattern: "design_first" } });
  });

  test("returns to the default pattern with null", () => {
    expect(
      validateWorkItemChanges(
        { pattern: null },
        item({ pattern: "design_first" }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { pattern: null } });
  });

  test("returns the default pattern as no pattern", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "implementation" },
        item({ pattern: "design_first" }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { pattern: null } });
  });

  test("changes the pattern of an item on hold", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "design_first" },
        item({ status: "on_hold" }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { pattern: "design_first" } });
  });

  test("changes the pattern of a failed item before the next run", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "design_first" },
        item({ status: "failed" }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { pattern: "design_first" } });
  });

  test.each<WorkItemStatus>([
    "running",
    "paused",
    "awaiting_input",
    "in_review",
    "done",
  ])("refuses a new pattern of an item that is %s", (status) => {
    expect(
      validateWorkItemChanges(
        { pattern: "design_first" },
        item({ status }),
        noProducts,
      ),
    ).toEqual({ ok: false, errors: [{ field: "pattern", code: "locked" }] });
  });

  test("refuses a new pattern of an item canceled in the middle of a run", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "design_first" },
        item({ status: "canceled", canceledMidRun: true }),
        noProducts,
      ),
    ).toEqual({ ok: false, errors: [{ field: "pattern", code: "locked" }] });
  });

  test("accepts the pattern that an item already has while the item runs", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "design_first" },
        item({ status: "running", pattern: "design_first" }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { pattern: "design_first" } });
  });

  test("accepts the default pattern of an item that has none while the item runs", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "implementation" },
        item({ status: "running" }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { pattern: null } });
  });

  test("rejects a pattern that the kind cannot choose", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "design_first" },
        item({ kind: "setup" }),
        noProducts,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "pattern", code: "invalid_value" }],
    });
  });

  test("checks the pattern against the kind that the change sends", () => {
    expect(
      validateWorkItemChanges(
        { kind: "bug", pattern: "design_first" },
        item(),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { kind: "bug", pattern: "design_first" } });
  });

  test("does not let the MCP entry change the pattern of a proposal of the factory", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "design_first" },
        item({ source: "improvement", entry: "mcp" }),
        noProducts,
      ),
    ).toEqual({ ok: false, errors: [{ field: "pattern", code: "locked" }] });
  });
});

describe("locksPattern", () => {
  test.each<[WorkItemStatus, boolean, boolean]>([
    ["todo", false, false],
    ["on_hold", false, false],
    ["failed", false, false],
    ["reported", false, false],
    ["canceled", false, false],
    ["canceled", true, true],
    ["running", false, true],
    ["paused", false, true],
    ["awaiting_input", false, true],
    ["in_review", false, true],
    ["done", false, true],
  ])(
    "tells whether the %s status (canceled mid-run: %p) locks the pattern",
    (status, canceledMidRun, expected) => {
      expect(locksPattern({ status, canceledMidRun })).toBe(expected);
    },
  );
});

describe("applyWorkItemChanges and the pattern", () => {
  const current = (kind: WorkItemKind, pattern: FlowPattern | null) =>
    item({ kind, pattern });

  test("sets the pattern", () => {
    expect(
      applyWorkItemChanges(current("feature", null), {
        pattern: "design_first",
      })?.pattern,
    ).toBe("design_first");
  });

  test("clears the pattern", () => {
    expect(
      applyWorkItemChanges(current("feature", "design_first"), {
        pattern: null,
      })?.pattern,
    ).toBeNull();
  });

  test("keeps the pattern when the change leaves it out", () => {
    expect(
      applyWorkItemChanges(current("feature", "design_first"), {
        title: "New",
      })?.pattern,
    ).toBe("design_first");
  });

  test("keeps the pattern when the kind changes within the implementation flow", () => {
    expect(
      applyWorkItemChanges(current("feature", "design_first"), { kind: "bug" })
        ?.pattern,
    ).toBe("design_first");
  });

  test("drops the pattern that the new kind cannot choose", () => {
    expect(
      applyWorkItemChanges(current("feature", "design_first"), {
        kind: "setup",
      })?.pattern,
    ).toBeNull();
  });

  test("tells that nothing changes for the same pattern", () => {
    expect(
      applyWorkItemChanges(current("feature", "design_first"), {
        pattern: "design_first",
      }),
    ).toBeUndefined();
  });

  test("tells that the pattern alone is a change", () => {
    expect(
      applyWorkItemChanges(current("feature", null), {
        pattern: "design_first",
      }),
    ).not.toBeUndefined();
  });
});

describe("createWorkItem and the pattern", () => {
  test("gives the new item the pattern of the input", () => {
    const valid = validateWorkItemInput(
      input({ pattern: "design_first" }),
      noProducts,
    );
    const created =
      valid.ok &&
      createWorkItem(
        valid.value,
        { generateId: () => "id", now: () => AT },
        { source: "ui", status: "todo" },
      );

    expect(created && created.pattern).toBe("design_first");
  });
});

describe("restoreWorkItem and the pattern", () => {
  const STORED: Parameters<typeof restoreWorkItem>[0] = {
    ...item(),
    kind: "feature",
    status: "todo",
    source: "ui",
    pattern: null,
  };

  test("restores a stored pattern", () => {
    const result = restoreWorkItem({ ...STORED, pattern: "design_first" });

    expect(result.ok && result.value.pattern).toBe("design_first");
  });

  test("restores a row without a pattern as no pattern", () => {
    const { pattern: _pattern, ...without } = STORED;

    const result = restoreWorkItem(without);

    expect(result.ok && result.value.pattern).toBeNull();
  });

  test("rejects a stored pattern that is not a pattern", () => {
    expect(restoreWorkItem({ ...STORED, pattern: "epic" })).toEqual({
      ok: false,
      errors: [{ field: "pattern", code: "invalid_value" }],
    });
  });

  test("rejects a stored pattern that the kind cannot choose", () => {
    expect(
      restoreWorkItem({ ...STORED, kind: "setup", pattern: "design_first" }),
    ).toEqual({
      ok: false,
      errors: [{ field: "pattern", code: "invalid_value" }],
    });
  });

  test("reports the pattern together with the other broken values", () => {
    expect(
      restoreWorkItem({ ...STORED, kind: "epic", pattern: "epic" }),
    ).toEqual({
      ok: false,
      errors: [
        { field: "kind", code: "invalid_value" },
        { field: "pattern", code: "invalid_value" },
      ],
    });
  });
});
