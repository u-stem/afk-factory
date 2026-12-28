import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq, sql } from "drizzle-orm";

import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { workItems } from "@/server/infrastructure/db/schema";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T09:00:00.123Z");
const UPDATED_AT = new Date("2026-12-01T10:30:00.456Z");
const LATER = new Date("2026-12-02T08:00:00.000Z");
const JUDGED_AT = new Date("2026-12-01T11:00:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function newItem(
  id: string,
  overrides: Partial<NewWorkItem> = {},
): NewWorkItem {
  return {
    id,
    title: `Title of ${id}`,
    kind: "feature",
    description: "Body",
    productId: null,
    repository: null,
    source: "github_issue",
    status: "todo",
    causedBy: null,
    pattern: null,
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
    ...overrides,
  };
}

function withItem(overrides: Partial<NewWorkItem> = {}) {
  const repository = createSqliteWorkItemRepository(db);
  repository.add(newItem("item-a", overrides));
  return repository;
}

// 列を直に読む。保存先が返す値の変換を挟まずに、書いた値を見るため。
function columnsOf(id: string) {
  return db
    .select({
      kind: workItems.kind,
      pattern: workItems.pattern,
      chosenBy: workItems.patternChosenBy,
      reason: workItems.patternReason,
      hardToUndo: workItems.patternHardToUndo,
      judgedAt: workItems.patternJudgedAt,
      updatedAt: workItems.updatedAt,
    })
    .from(workItems)
    .where(eq(workItems.id, id))
    .get();
}

function retry(): StatusChange {
  return {
    at: LATER,
    actor: "human",
    reason: "retry",
    runId: null,
    resetPatternJudgement: true,
  };
}

describe("storing who chose the pattern", () => {
  test("reads a new item without a chooser as one that nobody chose for", () => {
    const repository = withItem();

    expect(repository.findById("item-a")?.patternChosenBy).toBeNull();
  });

  test("reads a new item without a reason as one that has none", () => {
    const repository = withItem();

    expect(repository.findById("item-a")?.patternReason).toBeNull();
  });

  test("reads a new item without a mark as one that was not judged", () => {
    const repository = withItem();

    expect(repository.findById("item-a")?.patternJudgedAt).toBeNull();
  });

  test("stores the chooser, the reason, and the mark of a new item", () => {
    const repository = withItem({
      pattern: "requirements_first",
      patternChosenBy: "factory",
      patternReason: "The done condition is unclear.",
      patternHardToUndo: true,
      patternJudgedAt: JUDGED_AT,
      startAfter: null,
      recording: false,
    });

    expect(repository.findById("item-a")).toEqual(
      expect.objectContaining({
        pattern: "requirements_first",
        patternChosenBy: "factory",
        patternReason: "The done condition is unclear.",
        patternHardToUndo: true,
        patternJudgedAt: JUDGED_AT,
        startAfter: null,
        recording: false,
      }),
    );
  });

  test("writes the chooser, the reason, and the mark with an update", () => {
    const repository = withItem({
      patternChosenBy: "factory",
      patternReason: "Reason",
      patternHardToUndo: true,
      patternJudgedAt: JUDGED_AT,
      startAfter: null,
      recording: false,
    });

    repository.update("item-a", {
      title: "Title",
      kind: "feature",
      description: "Body",
      productId: null,
      repository: null,
      causedBy: null,
      pattern: "design_first",
      patternChosenBy: "human",
      patternReason: null,
      patternHardToUndo: null,
      patternJudgedAt: null,
      startAfter: null,
      recording: false,
      updatedAt: LATER,
    });

    expect(columnsOf("item-a")).toMatchObject({
      pattern: "design_first",
      chosenBy: "human",
      reason: null,
      hardToUndo: null,
      judgedAt: null,
    });
  });

  test("refuses to read a row whose chooser is not a chooser", () => {
    const repository = withItem();
    db.run(sql`UPDATE work_items SET pattern_chosen_by = 'agent'`);

    expect(() => repository.findById("item-a")).toThrow(
      "Invalid work item row item-a: patternChosenBy invalid_value",
    );
  });
});

describe("what keeps the update time", () => {
  test("setStatus leaves the update time as it was", () => {
    const repository = withItem();

    repository.setStatus("item-a", "todo", "running", {
      at: LATER,
      actor: "factory",
      reason: "start",
      runId: null,
    });

    expect(columnsOf("item-a")?.updatedAt).toEqual(UPDATED_AT);
  });

  test("move leaves the update time as it was", () => {
    const repository = withItem();
    repository.add(newItem("item-b"));

    repository.move("item-b", null);

    expect(columnsOf("item-a")?.updatedAt).toEqual(UPDATED_AT);
  });
});

describe("markPatternJudged", () => {
  test("writes the update time that was read as the mark", () => {
    const repository = withItem();

    repository.markPatternJudged("item-a", UPDATED_AT);

    expect(columnsOf("item-a")?.judgedAt).toEqual(UPDATED_AT);
  });

  test("tells that it wrote", () => {
    const repository = withItem();

    expect(repository.markPatternJudged("item-a", UPDATED_AT)).toBe(true);
  });

  test("leaves the update time as it was", () => {
    const repository = withItem();

    repository.markPatternJudged("item-a", UPDATED_AT);

    expect(columnsOf("item-a")?.updatedAt).toEqual(UPDATED_AT);
  });

  test("does not write when the text changed after the read", () => {
    const repository = withItem();

    repository.markPatternJudged("item-a", CREATED_AT);

    expect(columnsOf("item-a")?.judgedAt).toBeNull();
  });

  test("tells that it did not write when the text changed after the read", () => {
    const repository = withItem();

    expect(repository.markPatternJudged("item-a", CREATED_AT)).toBe(false);
  });

  test.each([
    "on_hold",
    "running",
    "paused",
    "awaiting_input",
    "in_review",
    "reported",
    "merge_checking",
    "done",
    "canceled",
    "failed",
  ] as const)("does not write when the item is %s", (status) => {
    const repository = withItem({ status });

    expect(repository.markPatternJudged("item-a", UPDATED_AT)).toBe(false);
  });

  test("does not write when the item has a pattern", () => {
    const repository = withItem({ pattern: "design_first" });

    expect(repository.markPatternJudged("item-a", UPDATED_AT)).toBe(false);
  });

  test("does not write when somebody chose, even the default", () => {
    const repository = withItem({ patternChosenBy: "human" });

    expect(repository.markPatternJudged("item-a", UPDATED_AT)).toBe(false);
  });

  test("does not write to a deleted item", () => {
    const repository = withItem();
    repository.markDeleted("item-a", LATER);

    expect(repository.markPatternJudged("item-a", UPDATED_AT)).toBe(false);
  });

  test("does not write to an item that is not there", () => {
    const repository = createSqliteWorkItemRepository(db);

    expect(repository.markPatternJudged("nothing", UPDATED_AT)).toBe(false);
  });
});

describe("the time that the text changed", () => {
  const values = {
    title: "Title",
    kind: "feature",
    description: "Body",
    productId: null,
    repository: null,
    causedBy: null,
    pattern: null,
    patternChosenBy: null,
    patternReason: null,
    patternHardToUndo: null,
    patternJudgedAt: null,
    startAfter: null,
    recording: false,
    updatedAt: LATER,
  } as const;

  test("reads a new item as one whose text never changed", () => {
    const repository = withItem();

    expect(repository.findById("item-a")?.textUpdatedAt).toBeNull();
  });

  test("stores the time of a new item", () => {
    const repository = withItem({ textUpdatedAt: JUDGED_AT });

    expect(repository.findById("item-a")?.textUpdatedAt).toEqual(JUDGED_AT);
  });

  test("writes the time with an update", () => {
    const repository = withItem();

    repository.update("item-a", { ...values, textUpdatedAt: LATER });

    expect(repository.findById("item-a")?.textUpdatedAt).toEqual(LATER);
  });

  test("keeps the time when the update leaves it out", () => {
    const repository = withItem({ textUpdatedAt: JUDGED_AT });

    repository.update("item-a", values);

    expect(repository.findById("item-a")?.textUpdatedAt).toEqual(JUDGED_AT);
  });
});

describe("clearPatternJudged", () => {
  // 印を書いた、判断を待っていたタスク。
  function marked(overrides: Partial<NewWorkItem> = {}) {
    const repository = withItem(overrides);
    repository.markPatternJudged("item-a", UPDATED_AT);
    return repository;
  }

  test("clears the mark that was written for the text that was read", () => {
    const repository = marked();

    repository.clearPatternJudged("item-a", UPDATED_AT);

    expect(columnsOf("item-a")?.judgedAt).toBeNull();
  });

  test("tells that it wrote", () => {
    const repository = marked();

    expect(repository.clearPatternJudged("item-a", UPDATED_AT)).toBe(true);
  });

  test("leaves the update time as it was", () => {
    const repository = marked();

    repository.clearPatternJudged("item-a", UPDATED_AT);

    expect(columnsOf("item-a")?.updatedAt).toEqual(UPDATED_AT);
  });

  test("lets the item be marked again", () => {
    const repository = marked();
    repository.clearPatternJudged("item-a", UPDATED_AT);

    expect(repository.markPatternJudged("item-a", UPDATED_AT)).toBe(true);
  });

  test("does not clear when the text changed after the read", () => {
    const repository = marked();

    expect(repository.clearPatternJudged("item-a", CREATED_AT)).toBe(false);
  });

  test("keeps a mark that was written for another text", () => {
    const repository = withItem({ patternJudgedAt: JUDGED_AT });

    repository.clearPatternJudged("item-a", UPDATED_AT);

    expect(columnsOf("item-a")?.judgedAt).toEqual(JUDGED_AT);
  });

  test("does not clear the mark of an item that the factory chose for", () => {
    const repository = marked();
    repository.chooseRoutedPattern("item-a", UPDATED_AT, {
      kind: "feature",
      pattern: "requirements_first",
      reason: null,
      hardToUndo: null,
    });

    expect(repository.clearPatternJudged("item-a", UPDATED_AT)).toBe(false);
  });

  test("does not clear the mark of an item that a human chose for", () => {
    const repository = marked({ patternChosenBy: "human" });

    expect(repository.clearPatternJudged("item-a", UPDATED_AT)).toBe(false);
  });

  test("clears the mark of an item on hold", () => {
    const repository = marked();
    repository.setStatus("item-a", "todo", "on_hold", {
      at: LATER,
      actor: "human",
      reason: "hold",
      runId: null,
    });

    repository.clearPatternJudged("item-a", UPDATED_AT);

    expect(columnsOf("item-a")?.judgedAt).toBeNull();
  });

  test("does not clear the mark of an item that has started", () => {
    const repository = marked();
    repository.setStatus("item-a", "todo", "running", {
      at: LATER,
      actor: "factory",
      reason: "start",
      runId: null,
    });

    expect(repository.clearPatternJudged("item-a", UPDATED_AT)).toBe(false);
  });

  test("does not write to a deleted item", () => {
    const repository = marked();
    repository.markDeleted("item-a", LATER);

    expect(repository.clearPatternJudged("item-a", UPDATED_AT)).toBe(false);
  });
});

describe("markPatternJudged and chooseRoutedPattern together", () => {
  const choice = {
    kind: "feature",
    pattern: "requirements_first",
    reason: null,
    hardToUndo: null,
  } as const;

  test("the mark is refused after the choice, because the factory chose", () => {
    const repository = withItem();

    repository.chooseRoutedPattern("item-a", UPDATED_AT, choice);

    expect(repository.markPatternJudged("item-a", UPDATED_AT)).toBe(false);
  });

  test("the choice is written after the mark with the same read", () => {
    const repository = withItem();

    repository.markPatternJudged("item-a", UPDATED_AT);

    expect(repository.chooseRoutedPattern("item-a", UPDATED_AT, choice)).toBe(
      true,
    );
  });

  test("the mark stays after the choice that followed it", () => {
    const repository = withItem();
    repository.markPatternJudged("item-a", UPDATED_AT);

    repository.chooseRoutedPattern("item-a", UPDATED_AT, choice);

    expect(columnsOf("item-a")?.judgedAt).toEqual(UPDATED_AT);
  });
});

describe("chooseRoutedPattern", () => {
  const requirements = {
    kind: "feature",
    pattern: "requirements_first",
    reason: "The done condition is unclear.",
    hardToUndo: null,
  } as const;

  test("writes whether the change is hard to undo", () => {
    const repository = withItem();

    repository.chooseRoutedPattern("item-a", UPDATED_AT, {
      ...requirements,
      hardToUndo: true,
    });

    expect(columnsOf("item-a")?.hardToUndo).toBe(true);
  });

  test("writes the pattern, the factory as the chooser, and the reason", () => {
    const repository = withItem();

    repository.chooseRoutedPattern("item-a", UPDATED_AT, requirements);

    expect(columnsOf("item-a")).toMatchObject({
      pattern: "requirements_first",
      chosenBy: "factory",
      reason: "The done condition is unclear.",
    });
  });

  test("writes the kind with the pattern", () => {
    const repository = withItem();

    repository.chooseRoutedPattern("item-a", UPDATED_AT, {
      ...requirements,
      kind: "bug",
    });

    expect(columnsOf("item-a")?.kind).toBe("bug");
  });

  test("does not write the kind when the item changed after the read", () => {
    const repository = withItem();

    repository.chooseRoutedPattern("item-a", CREATED_AT, {
      ...requirements,
      kind: "bug",
    });

    expect(columnsOf("item-a")?.kind).toBe("feature");
  });

  test("tells that it wrote", () => {
    const repository = withItem();

    expect(
      repository.chooseRoutedPattern("item-a", UPDATED_AT, requirements),
    ).toBe(true);
  });

  test("writes the default pattern as no pattern", () => {
    const repository = withItem();

    repository.chooseRoutedPattern("item-a", UPDATED_AT, {
      kind: "feature",
      pattern: "implementation",
      reason: "Nothing is open.",
      hardToUndo: null,
    });

    expect(columnsOf("item-a")).toMatchObject({
      pattern: null,
      chosenBy: "factory",
      reason: "Nothing is open.",
    });
  });

  test("writes no reason when there is none", () => {
    const repository = withItem();

    repository.chooseRoutedPattern("item-a", UPDATED_AT, {
      kind: "feature",
      pattern: "requirements_first",
      reason: null,
      hardToUndo: null,
    });

    expect(columnsOf("item-a")?.reason).toBeNull();
  });

  test("leaves the update time as it was", () => {
    const repository = withItem();

    repository.chooseRoutedPattern("item-a", UPDATED_AT, requirements);

    expect(columnsOf("item-a")?.updatedAt).toEqual(UPDATED_AT);
  });

  test("does not write the mark", () => {
    const repository = withItem();

    repository.chooseRoutedPattern("item-a", UPDATED_AT, requirements);

    expect(columnsOf("item-a")?.judgedAt).toBeNull();
  });

  test("does not write when the text changed after the read", () => {
    const repository = withItem();

    repository.chooseRoutedPattern("item-a", CREATED_AT, requirements);

    expect(columnsOf("item-a")?.pattern).toBeNull();
  });

  test("tells that it did not write when the text changed after the read", () => {
    const repository = withItem();

    expect(
      repository.chooseRoutedPattern("item-a", CREATED_AT, requirements),
    ).toBe(false);
  });

  test.each([
    "running",
    "paused",
    "awaiting_input",
    "in_review",
    "reported",
    "merge_checking",
    "done",
    "canceled",
    "failed",
  ] as const)("does not write when the item is %s", (status) => {
    const repository = withItem({ status });

    expect(
      repository.chooseRoutedPattern("item-a", UPDATED_AT, requirements),
    ).toBe(false);
  });

  test("writes to an item on hold and leaves it on hold", () => {
    const repository = withItem({ status: "on_hold" });

    expect(
      repository.chooseRoutedPattern("item-a", UPDATED_AT, requirements),
    ).toBe(true);
    expect(repository.findById("item-a")).toMatchObject({
      status: "on_hold",
      pattern: "requirements_first",
      patternChosenBy: "factory",
    });
  });

  test("does not write over a pattern", () => {
    const repository = withItem({ pattern: "design_first" });

    repository.chooseRoutedPattern("item-a", UPDATED_AT, requirements);

    expect(columnsOf("item-a")?.pattern).toBe("design_first");
  });

  test("does not write over a human choice of the default", () => {
    const repository = withItem({ patternChosenBy: "human" });

    repository.chooseRoutedPattern("item-a", UPDATED_AT, requirements);

    expect(columnsOf("item-a")?.chosenBy).toBe("human");
  });

  test("does not write to a deleted item", () => {
    const repository = withItem();
    repository.markDeleted("item-a", LATER);

    expect(
      repository.chooseRoutedPattern("item-a", UPDATED_AT, requirements),
    ).toBe(false);
  });

  test("does not write when the kind cannot choose the pattern", () => {
    const repository = withItem({ kind: "setup" });

    expect(
      repository.chooseRoutedPattern("item-a", UPDATED_AT, requirements),
    ).toBe(false);
  });

  test("refuses to read a row whose kind is not a kind", () => {
    const repository = withItem();
    db.run(sql`UPDATE work_items SET kind = 'epic'`);

    expect(() =>
      repository.chooseRoutedPattern("item-a", UPDATED_AT, requirements),
    ).toThrow("Invalid work item row item-a: kind invalid_value");
  });
});

describe("resetting the judgement at a retry", () => {
  function failedItem(overrides: Partial<NewWorkItem>) {
    const repository = withItem({ status: "failed", ...overrides });
    return repository;
  }

  test("clears the mark", () => {
    const repository = failedItem({ patternJudgedAt: JUDGED_AT });

    repository.setStatus("item-a", "failed", "todo", retry());

    expect(columnsOf("item-a")?.judgedAt).toBeNull();
  });

  test("keeps the mark when the change does not ask for a reset", () => {
    const repository = failedItem({ patternJudgedAt: JUDGED_AT });

    repository.setStatus("item-a", "failed", "todo", {
      at: LATER,
      actor: "human",
      reason: "retry",
      runId: null,
    });

    expect(columnsOf("item-a")?.judgedAt).toEqual(JUDGED_AT);
  });

  test("clears whether the change is hard to undo when the factory chose the default pattern", () => {
    const repository = failedItem({
      patternChosenBy: "factory",
      patternReason: null,
      patternHardToUndo: false,
    });

    repository.setStatus("item-a", "failed", "todo", retry());

    expect(columnsOf("item-a")?.hardToUndo).toBeNull();
  });

  test("clears the chooser when the factory chose the default pattern", () => {
    const repository = failedItem({
      patternChosenBy: "factory",
      patternReason: "Nothing is open.",
      patternHardToUndo: null,
    });

    repository.setStatus("item-a", "failed", "todo", retry());

    expect(columnsOf("item-a")?.chosenBy).toBeNull();
  });

  test("clears the reason when the factory chose the default pattern", () => {
    const repository = failedItem({
      patternChosenBy: "factory",
      patternReason: "Nothing is open.",
      patternHardToUndo: null,
    });

    repository.setStatus("item-a", "failed", "todo", retry());

    expect(columnsOf("item-a")?.reason).toBeNull();
  });

  test("keeps the requirements pattern that the factory chose", () => {
    const repository = failedItem({
      pattern: "requirements_first",
      patternChosenBy: "factory",
      patternReason: "The done condition is unclear.",
      patternHardToUndo: null,
    });

    repository.setStatus("item-a", "failed", "todo", retry());

    expect(columnsOf("item-a")).toMatchObject({
      pattern: "requirements_first",
      chosenBy: "factory",
      reason: "The done condition is unclear.",
    });
  });

  test("keeps the human choice of the default pattern", () => {
    const repository = failedItem({ patternChosenBy: "human" });

    repository.setStatus("item-a", "failed", "todo", retry());

    expect(columnsOf("item-a")?.chosenBy).toBe("human");
  });

  test("clears the mark of an item that a human chose for", () => {
    const repository = failedItem({
      patternChosenBy: "human",
      patternJudgedAt: JUDGED_AT,
    });

    repository.setStatus("item-a", "failed", "todo", retry());

    expect(columnsOf("item-a")?.judgedAt).toBeNull();
  });

  test("leaves the update time as it was", () => {
    const repository = failedItem({ patternChosenBy: "factory" });

    repository.setStatus("item-a", "failed", "todo", retry());

    expect(columnsOf("item-a")?.updatedAt).toEqual(UPDATED_AT);
  });

  test("writes nothing when the status is not the one that was read", () => {
    const repository = failedItem({ patternJudgedAt: JUDGED_AT });

    repository.setStatus("item-a", "canceled", "todo", retry());

    expect(columnsOf("item-a")?.judgedAt).toEqual(JUDGED_AT);
  });
});
