import { describe, expect, test } from "bun:test";

import type { FlowPattern } from "@/server/domain/flow-pattern";
import {
  applyWorkItemChanges,
  createWorkItem,
  locksPattern,
  restoreWorkItem,
  ROUTED_SOURCES,
  routesPattern,
  storedPatternOf,
  validateWorkItemChanges,
  validateWorkItemInput,
  WORK_ITEM_SOURCES,
  WORK_ITEM_STATUSES,
  type WorkItem,
  type WorkItemKind,
  type WorkItemSource,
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
    ).toEqual({
      ok: true,
      value: { pattern: "design_first", patternChosenBy: "human" },
    });
  });

  test("returns to the default pattern with null", () => {
    expect(
      validateWorkItemChanges(
        { pattern: null },
        item({ pattern: "design_first" }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { pattern: null, patternChosenBy: "human" } });
  });

  test("returns the default pattern as no pattern", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "implementation" },
        item({ pattern: "design_first" }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { pattern: null, patternChosenBy: "human" } });
  });

  test("changes the pattern of an item on hold", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "design_first" },
        item({ status: "on_hold" }),
        noProducts,
      ),
    ).toEqual({
      ok: true,
      value: { pattern: "design_first", patternChosenBy: "human" },
    });
  });

  test("changes the pattern of a failed item before the next run", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "design_first" },
        item({ status: "failed" }),
        noProducts,
      ),
    ).toEqual({
      ok: true,
      value: { pattern: "design_first", patternChosenBy: "human" },
    });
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

  test("keeps the chooser when the same pattern is sent while the item runs", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "requirements_first" },
        item({
          status: "running",
          pattern: "requirements_first",
          patternChosenBy: "factory",
        }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { pattern: "requirements_first" } });
  });

  test("keeps the chooser when the same pattern is sent to an item that was canceled in the middle of a run", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "requirements_first" },
        item({
          status: "canceled",
          canceledMidRun: true,
          pattern: "requirements_first",
          patternChosenBy: "factory",
        }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { pattern: "requirements_first" } });
  });

  test("records the human when the same pattern is sent to an item that does not run", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "requirements_first" },
        item({
          status: "failed",
          pattern: "requirements_first",
          patternChosenBy: "factory",
        }),
        noProducts,
      ),
    ).toEqual({
      ok: true,
      value: { pattern: "requirements_first", patternChosenBy: "human" },
    });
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
    ).toEqual({
      ok: true,
      value: { kind: "bug", pattern: "design_first", patternChosenBy: "human" },
    });
  });

  test("refuses even the current pattern when an unknown kind is sent while the item runs", () => {
    expect(
      validateWorkItemChanges(
        { kind: "epic", pattern: "design_first" },
        item({ status: "running", pattern: "design_first" }),
        noProducts,
      ),
    ).toEqual({
      ok: false,
      errors: [
        { field: "kind", code: "invalid_value" },
        { field: "pattern", code: "locked" },
      ],
    });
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
  // 状態を足すと、ここに足すまで型検査が通らない。
  const LOCKED: Record<WorkItemStatus, boolean> = {
    todo: false,
    on_hold: false,
    running: true,
    paused: true,
    awaiting_input: true,
    in_review: true,
    reported: false,
    merge_checking: true,
    awaiting_children: true,
    done: true,
    failed: false,
    canceled: false,
  };

  test.each(WORK_ITEM_STATUSES)(
    "tells whether the %s status locks the pattern",
    (status) => {
      expect(locksPattern({ status, canceledMidRun: false })).toBe(
        LOCKED[status],
      );
    },
  );

  test("locks the pattern of an item that was canceled mid-run", () => {
    expect(locksPattern({ status: "canceled", canceledMidRun: true })).toBe(
      true,
    );
  });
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

describe("storedPatternOf", () => {
  test("stores the default pattern of the kind as no pattern", () => {
    expect(storedPatternOf("feature", "implementation")).toBeNull();
  });

  test("stores another pattern as it is", () => {
    expect(storedPatternOf("feature", "requirements_first")).toBe(
      "requirements_first",
    );
  });

  test("tells that the kind cannot choose the pattern", () => {
    expect(storedPatternOf("setup", "requirements_first")).toBeUndefined();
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

describe("validateWorkItemInput and who chose the pattern", () => {
  test("records no chooser when no pattern is sent", () => {
    const result = validateWorkItemInput(input(), noProducts);

    expect(result.ok && result.value.patternChosenBy).toBeNull();
  });

  test("records the human when a pattern is sent", () => {
    const result = validateWorkItemInput(
      input({ pattern: "design_first" }),
      noProducts,
    );

    expect(result.ok && result.value.patternChosenBy).toBe("human");
  });

  test("records the human when the default pattern is sent", () => {
    const result = validateWorkItemInput(
      input({ pattern: "implementation" }),
      noProducts,
    );

    expect(result.ok && result.value.patternChosenBy).toBe("human");
  });

  test("records the human when a null pattern is sent on purpose", () => {
    const result = validateWorkItemInput(input({ pattern: null }), noProducts);

    expect(result.ok && result.value.patternChosenBy).toBe("human");
  });
});

describe("validateWorkItemChanges and who chose the pattern", () => {
  const factoryItem = (overrides: Partial<WorkItem> = {}) =>
    item({
      pattern: "requirements_first",
      patternChosenBy: "factory",
      patternReason: "The done condition is unclear.",
      ...overrides,
    });

  test("records the human when the pattern is the same as now", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "design_first" },
        item({ pattern: "design_first" }),
        noProducts,
      ),
    ).toEqual({
      ok: true,
      value: { pattern: "design_first", patternChosenBy: "human" },
    });
  });

  test("lets a human choice win over the choice of the factory", () => {
    expect(
      validateWorkItemChanges(
        { title: "New", pattern: "design_first" },
        factoryItem(),
        noProducts,
      ),
    ).toEqual({
      ok: true,
      value: {
        title: "New",
        pattern: "design_first",
        patternChosenBy: "human",
      },
    });
  });

  test("clears the choice of the factory when the title changes", () => {
    expect(
      validateWorkItemChanges({ title: "New" }, factoryItem(), noProducts),
    ).toEqual({
      ok: true,
      value: { title: "New", pattern: null, patternChosenBy: null },
    });
  });

  test("clears the choice of the factory when the description changes", () => {
    expect(
      validateWorkItemChanges(
        { description: "New" },
        factoryItem(),
        noProducts,
      ),
    ).toEqual({
      ok: true,
      value: { description: "New", pattern: null, patternChosenBy: null },
    });
  });

  test("keeps the choice of the factory when the title is the same", () => {
    expect(
      validateWorkItemChanges({ title: "Title" }, factoryItem(), noProducts),
    ).toEqual({ ok: true, value: { title: "Title" } });
  });

  test("keeps the choice of the factory when only the kind changes", () => {
    expect(
      validateWorkItemChanges({ kind: "bug" }, factoryItem(), noProducts),
    ).toEqual({ ok: true, value: { kind: "bug" } });
  });

  test("keeps the choice of the factory while a run holds the pattern", () => {
    expect(
      validateWorkItemChanges(
        { title: "New" },
        factoryItem({ status: "running" }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { title: "New" } });
  });

  test("keeps the choice of a human when the title changes", () => {
    expect(
      validateWorkItemChanges(
        { title: "New" },
        item({ pattern: "design_first", patternChosenBy: "human" }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { title: "New" } });
  });

  test("clears a factory choice of the default pattern when the title changes", () => {
    expect(
      validateWorkItemChanges(
        { title: "New" },
        item({ patternChosenBy: "factory" }),
        noProducts,
      ),
    ).toEqual({
      ok: true,
      value: { title: "New", pattern: null, patternChosenBy: null },
    });
  });

  test("keeps a factory choice when the MCP entry changes the title", () => {
    expect(
      validateWorkItemChanges(
        { title: "New" },
        item({ patternChosenBy: "factory", entry: "mcp" }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { title: "New" } });
  });

  test("keeps a factory choice when the MCP entry changes the description", () => {
    expect(
      validateWorkItemChanges(
        { description: "New" },
        item({
          pattern: "requirements_first",
          patternChosenBy: "factory",
          entry: "mcp",
        }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { description: "New" } });
  });

  test("still refuses the pattern from the MCP entry", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "design_first" },
        item({ entry: "mcp" }),
        noProducts,
      ),
    ).toEqual({ ok: false, errors: [{ field: "pattern", code: "locked" }] });
  });
});

describe("applyWorkItemChanges and who chose the pattern", () => {
  const JUDGED_AT = new Date("2026-12-02T00:00:00.000Z");
  const factoryItem = () =>
    item({
      pattern: "requirements_first",
      patternChosenBy: "factory",
      patternReason: "The done condition is unclear.",
      patternJudgedAt: JUDGED_AT,
    });

  test("records the human choice", () => {
    expect(
      applyWorkItemChanges(item(), {
        pattern: "design_first",
        patternChosenBy: "human",
      })?.patternChosenBy,
    ).toBe("human");
  });

  test("clears the judgement that the change is hard to undo when a human chooses", () => {
    expect(
      applyWorkItemChanges(
        { ...factoryItem(), patternHardToUndo: true },
        { pattern: "design_first", patternChosenBy: "human" },
      )?.patternHardToUndo,
    ).toBeNull();
  });

  test("keeps the judgement that the change is hard to undo when only the title changes", () => {
    expect(
      applyWorkItemChanges(
        { ...factoryItem(), patternHardToUndo: true },
        { title: "New" },
      )?.patternHardToUndo,
    ).toBe(true);
  });

  test("clears the reason of the factory when a human chooses", () => {
    expect(
      applyWorkItemChanges(factoryItem(), {
        pattern: "design_first",
        patternChosenBy: "human",
      })?.patternReason,
    ).toBeNull();
  });

  test("clears the judgement mark when a human chooses", () => {
    expect(
      applyWorkItemChanges(factoryItem(), {
        pattern: "design_first",
        patternChosenBy: "human",
      })?.patternJudgedAt,
    ).toBeNull();
  });

  test("tells that a human choice of the same pattern is a change", () => {
    expect(
      applyWorkItemChanges(item({ pattern: "design_first" }), {
        pattern: "design_first",
        patternChosenBy: "human",
      }),
    ).not.toBeUndefined();
  });

  test("tells that nothing changes when the human already chose it", () => {
    expect(
      applyWorkItemChanges(
        item({ pattern: "design_first", patternChosenBy: "human" }),
        { pattern: "design_first", patternChosenBy: "human" },
      ),
    ).toBeUndefined();
  });

  test("clears the pattern of the factory", () => {
    expect(
      applyWorkItemChanges(factoryItem(), {
        title: "New",
        pattern: null,
        patternChosenBy: null,
      })?.pattern,
    ).toBeNull();
  });

  test("clears the chooser of the factory", () => {
    expect(
      applyWorkItemChanges(factoryItem(), {
        title: "New",
        pattern: null,
        patternChosenBy: null,
      })?.patternChosenBy,
    ).toBeNull();
  });

  test("clears the reason of the factory", () => {
    expect(
      applyWorkItemChanges(factoryItem(), {
        title: "New",
        pattern: null,
        patternChosenBy: null,
      })?.patternReason,
    ).toBeNull();
  });

  test("keeps the judgement mark when the factory choice is cleared", () => {
    expect(
      applyWorkItemChanges(factoryItem(), {
        title: "New",
        pattern: null,
        patternChosenBy: null,
      })?.patternJudgedAt,
    ).toEqual(JUDGED_AT);
  });

  test("keeps the chooser when the change leaves the pattern out", () => {
    expect(
      applyWorkItemChanges(factoryItem(), { kind: "bug" })?.patternChosenBy,
    ).toBe("factory");
  });

  test("keeps the reason when the change leaves the pattern out", () => {
    expect(
      applyWorkItemChanges(factoryItem(), { kind: "bug" })?.patternReason,
    ).toBe("The done condition is unclear.");
  });

  test("clears the chooser when the new kind drops the pattern", () => {
    expect(
      applyWorkItemChanges(factoryItem(), { kind: "setup" })?.patternChosenBy,
    ).toBeNull();
  });

  test("clears the reason when the new kind drops the pattern", () => {
    expect(
      applyWorkItemChanges(factoryItem(), { kind: "setup" })?.patternReason,
    ).toBeNull();
  });

  test("keeps the human chooser of the default pattern when the kind changes", () => {
    expect(
      applyWorkItemChanges(item({ patternChosenBy: "human" }), { kind: "bug" })
        ?.patternChosenBy,
    ).toBe("human");
  });
});

describe("createWorkItem and who chose the pattern", () => {
  const created = (overrides: Record<string, unknown>) => {
    const valid = validateWorkItemInput(input(overrides), noProducts);
    if (!valid.ok) throw new Error("the input should be valid");
    return createWorkItem(
      valid.value,
      { generateId: () => "id", now: () => AT },
      { source: "ui", status: "todo" },
    );
  };

  test("gives the new item the human chooser", () => {
    expect(created({ pattern: "design_first" }).patternChosenBy).toBe("human");
  });

  test("gives the new item no chooser when no pattern is sent", () => {
    expect(created({}).patternChosenBy).toBeNull();
  });

  test("gives the new item no reason", () => {
    expect(created({}).patternReason).toBeNull();
  });

  test("gives the new item no judgement mark", () => {
    expect(created({}).patternJudgedAt).toBeNull();
  });
});

describe("restoreWorkItem and who chose the pattern", () => {
  const STORED: Parameters<typeof restoreWorkItem>[0] = {
    ...item(),
    kind: "feature",
    status: "todo",
    source: "ui",
    pattern: null,
  };

  test("restores a stored chooser", () => {
    const result = restoreWorkItem({ ...STORED, patternChosenBy: "factory" });

    expect(result.ok && result.value.patternChosenBy).toBe("factory");
  });

  test("restores a row without a chooser as no chooser", () => {
    const result = restoreWorkItem(STORED);

    expect(result.ok && result.value.patternChosenBy).toBeNull();
  });

  test("rejects a stored chooser that is not a chooser", () => {
    expect(restoreWorkItem({ ...STORED, patternChosenBy: "agent" })).toEqual({
      ok: false,
      errors: [{ field: "patternChosenBy", code: "invalid_value" }],
    });
  });

  test("restores a stored reason", () => {
    const result = restoreWorkItem({ ...STORED, patternReason: "Unclear." });

    expect(result.ok && result.value.patternReason).toBe("Unclear.");
  });

  test("restores a row without a reason as no reason", () => {
    const result = restoreWorkItem(STORED);

    expect(result.ok && result.value.patternReason).toBeNull();
  });

  test("restores a stored judgement mark", () => {
    const result = restoreWorkItem({ ...STORED, patternJudgedAt: AT });

    expect(result.ok && result.value.patternJudgedAt).toEqual(AT);
  });

  test("restores a row without a judgement mark as no mark", () => {
    const result = restoreWorkItem(STORED);

    expect(result.ok && result.value.patternJudgedAt).toBeNull();
  });

  test("rejects a judgement mark that is not a time", () => {
    expect(
      restoreWorkItem({ ...STORED, patternJudgedAt: new Date(Number.NaN) }),
    ).toEqual({
      ok: false,
      errors: [{ field: "patternJudgedAt", code: "invalid_value" }],
    });
  });

  test("restores the time that the text changed", () => {
    const result = restoreWorkItem({ ...STORED, textUpdatedAt: AT });

    expect(result.ok && result.value.textUpdatedAt).toEqual(AT);
  });

  test("restores a row without the time as one whose text never changed", () => {
    const result = restoreWorkItem(STORED);

    expect(result.ok && result.value.textUpdatedAt).toBeNull();
  });

  test("rejects a time of the text change that is not a time", () => {
    expect(
      restoreWorkItem({ ...STORED, textUpdatedAt: new Date(Number.NaN) }),
    ).toEqual({
      ok: false,
      errors: [{ field: "textUpdatedAt", code: "invalid_value" }],
    });
  });
});

describe("validateWorkItemChanges and returning the pattern to the factory", () => {
  const JUDGED_AT = new Date("2026-12-02T00:00:00.000Z");
  // 元が GitHub の Issue で、人がパターンを選んだタスク。
  const humanItem = (
    overrides: Partial<WorkItem> & {
      readonly canceledMidRun?: boolean;
      readonly entry?: "human" | "mcp";
    } = {},
  ) =>
    item({
      source: "github_issue",
      pattern: "design_first",
      patternChosenBy: "human",
      ...overrides,
    });
  const CLEARED = {
    pattern: null,
    patternChosenBy: null,
    patternJudgedAt: null,
  };

  test("clears the choice of a human", () => {
    expect(
      validateWorkItemChanges(
        { returnPatternToFactory: true },
        humanItem(),
        noProducts,
      ),
    ).toEqual({ ok: true, value: CLEARED });
  });

  test("clears the choice of the factory", () => {
    expect(
      validateWorkItemChanges(
        { returnPatternToFactory: true },
        humanItem({
          pattern: "requirements_first",
          patternChosenBy: "factory",
          patternJudgedAt: JUDGED_AT,
        }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: CLEARED });
  });

  test("accepts an item that nobody has chosen for", () => {
    expect(
      validateWorkItemChanges(
        { returnPatternToFactory: true },
        humanItem({ pattern: null, patternChosenBy: null }),
        noProducts,
      ),
    ).toEqual({ ok: true, value: CLEARED });
  });

  test("keeps the other changes of the same request", () => {
    expect(
      validateWorkItemChanges(
        { title: "New", returnPatternToFactory: true },
        humanItem(),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { title: "New", ...CLEARED } });
  });

  test("does nothing when the value is false", () => {
    expect(
      validateWorkItemChanges(
        { title: "New", returnPatternToFactory: false },
        humanItem(),
        noProducts,
      ),
    ).toEqual({ ok: true, value: { title: "New" } });
  });

  test.each<WorkItemSource>(["ui", "mcp", "cli"])(
    "accepts an item from %s",
    (source) => {
      expect(
        validateWorkItemChanges(
          { returnPatternToFactory: true },
          humanItem({ source }),
          noProducts,
        ).ok,
      ).toBe(true);
    },
  );

  test.each<[string, Partial<Parameters<typeof humanItem>[0]>]>([
    ["an improvement proposal", { source: "improvement" }],
    [
      "a child that was split from a design",
      { source: "ui", splitChild: true },
    ],
  ])("refuses %s", (_case, overrides) => {
    expect(
      validateWorkItemChanges(
        { returnPatternToFactory: true },
        humanItem(overrides),
        noProducts,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "returnPatternToFactory", code: "invalid_value" }],
    });
  });

  test("refuses an item of a flow that cannot choose a pattern", () => {
    expect(
      validateWorkItemChanges(
        { returnPatternToFactory: true },
        humanItem({ kind: "investigation", pattern: null }),
        noProducts,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "returnPatternToFactory", code: "invalid_value" }],
    });
  });

  test("refuses an item once a run has started", () => {
    expect(
      validateWorkItemChanges(
        { returnPatternToFactory: true },
        humanItem({ status: "running" }),
        noProducts,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "returnPatternToFactory", code: "locked" }],
    });
  });

  test("refuses an item that was canceled in the middle of a run", () => {
    expect(
      validateWorkItemChanges(
        { returnPatternToFactory: true },
        humanItem({ status: "canceled", canceledMidRun: true }),
        noProducts,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "returnPatternToFactory", code: "locked" }],
    });
  });

  test("refuses the request of the MCP entry", () => {
    expect(
      validateWorkItemChanges(
        { returnPatternToFactory: true },
        humanItem({ entry: "mcp" }),
        noProducts,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "returnPatternToFactory", code: "locked" }],
    });
  });

  test("refuses a request that also chooses a pattern", () => {
    expect(
      validateWorkItemChanges(
        { pattern: "requirements_first", returnPatternToFactory: true },
        humanItem(),
        noProducts,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "patternChosenBy", code: "invalid_value" }],
    });
  });

  test("refuses a request that also sends a null pattern", () => {
    expect(
      validateWorkItemChanges(
        { pattern: null, returnPatternToFactory: true },
        humanItem(),
        noProducts,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "patternChosenBy", code: "invalid_value" }],
    });
  });
});

describe("applyWorkItemChanges and returning the pattern to the factory", () => {
  const JUDGED_AT = new Date("2026-12-02T00:00:00.000Z");
  const CLEARED = {
    pattern: null,
    patternChosenBy: null,
    patternJudgedAt: null,
  } as const;
  const chosenItem = () =>
    item({
      source: "github_issue",
      pattern: "requirements_first",
      patternChosenBy: "factory",
      patternReason: "The done condition is unclear.",
      patternJudgedAt: JUDGED_AT,
    });

  test("clears the pattern", () => {
    expect(applyWorkItemChanges(chosenItem(), CLEARED)?.pattern).toBeNull();
  });

  test("clears the chooser", () => {
    expect(
      applyWorkItemChanges(chosenItem(), CLEARED)?.patternChosenBy,
    ).toBeNull();
  });

  test("clears the reason", () => {
    expect(
      applyWorkItemChanges(chosenItem(), CLEARED)?.patternReason,
    ).toBeNull();
  });

  test("clears the judgement mark", () => {
    expect(
      applyWorkItemChanges(chosenItem(), CLEARED)?.patternJudgedAt,
    ).toBeNull();
  });

  test("clears the choice of a human", () => {
    expect(
      applyWorkItemChanges(
        item({
          source: "github_issue",
          pattern: "design_first",
          patternChosenBy: "human",
        }),
        CLEARED,
      )?.patternChosenBy,
    ).toBeNull();
  });

  test("tells that a judged item without a pattern is a change", () => {
    expect(
      applyWorkItemChanges(
        item({
          source: "github_issue",
          patternChosenBy: "factory",
          patternJudgedAt: JUDGED_AT,
        }),
        CLEARED,
      ),
    ).not.toBeUndefined();
  });

  test("tells that an item that nobody chose for does not change", () => {
    expect(
      applyWorkItemChanges(item({ source: "github_issue" }), CLEARED),
    ).toBeUndefined();
  });
});

describe("ROUTED_SOURCES", () => {
  test.each([...ROUTED_SOURCES])(
    "is a source that a work item can have (%s)",
    (source) => {
      expect(WORK_ITEM_SOURCES).toContain(source);
    },
  );
});

describe("routesPattern", () => {
  test.each<WorkItemSource>(["ui", "mcp", "cli", "github_issue"])(
    "is true for an implementation item from %s",
    (source) => {
      expect(routesPattern({ source, kind: "bug" })).toBe(true);
    },
  );

  test("is false for a child that was split from a design", () => {
    expect(
      routesPattern({ source: "ui", kind: "feature", splitChild: true }),
    ).toBe(false);
  });

  test.each<WorkItemSource>(["github_pull_request", "improvement", "audit"])(
    "is false for an item from %s",
    (source) => {
      expect(routesPattern({ source, kind: "feature" })).toBe(false);
    },
  );

  test.each<WorkItemKind>(["setup", "investigation", "review"])(
    "is false for the %s kind, which is not the implementation flow",
    (kind) => {
      expect(routesPattern({ source: "github_issue", kind })).toBe(false);
    },
  );
});
