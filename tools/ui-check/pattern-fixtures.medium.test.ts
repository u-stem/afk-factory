import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

import { chooseRoutedPatternIn } from "./pattern-fixtures";

const AT = new Date("2026-12-15T09:00:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.$client.close();
});

// 待機中の Issue の項目を足し、ID を返す。
function addIssueItem(status: "todo" | "on_hold" = "todo"): string {
  const id = Bun.randomUUIDv7();
  createSqliteWorkItemRepository(db).add({
    id,
    title: "Issue item",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    source: "github_issue",
    status,
    createdAt: AT,
    updatedAt: AT,
  });
  return id;
}

function stored(id: string) {
  return createSqliteWorkItemRepository(db).findById(id);
}

describe("chooseRoutedPatternIn", () => {
  test("writes the pattern that the factory chose", () => {
    const id = addIssueItem();

    chooseRoutedPatternIn(db, id, {
      pattern: "requirements_first",
      reason: "Unclear.",
    });

    expect(stored(id)?.pattern).toBe("requirements_first");
  });

  test("records the factory as the chooser", () => {
    const id = addIssueItem();

    chooseRoutedPatternIn(db, id, {
      pattern: "requirements_first",
      reason: "Unclear.",
    });

    expect(stored(id)?.patternChosenBy).toBe("factory");
  });

  test("writes the reason", () => {
    const id = addIssueItem();

    chooseRoutedPatternIn(db, id, {
      pattern: "requirements_first",
      reason: "Unclear.",
    });

    expect(stored(id)?.patternReason).toBe("Unclear.");
  });

  test("writes no reason when there is none", () => {
    const id = addIssueItem();

    chooseRoutedPatternIn(db, id, {
      pattern: "requirements_first",
      reason: null,
    });

    expect(stored(id)?.patternReason).toBeNull();
  });

  test("refuses an item that is not waiting", () => {
    const id = addIssueItem("on_hold");

    expect(() =>
      chooseRoutedPatternIn(db, id, {
        pattern: "requirements_first",
        reason: null,
      }),
    ).toThrow("could not be chosen");
  });

  test("refuses an item that does not exist", () => {
    expect(() =>
      chooseRoutedPatternIn(db, "missing", {
        pattern: "requirements_first",
        reason: null,
      }),
    ).toThrow("No work item");
  });
});

describe("chooseRoutedPatternIn when the factory tried and chose nothing", () => {
  test("writes the mark of the attempt for the text of the item", () => {
    const id = addIssueItem();

    chooseRoutedPatternIn(db, id, null);

    expect(stored(id)?.patternJudgedAt).toEqual(AT);
  });

  test("leaves the pattern empty", () => {
    const id = addIssueItem();

    chooseRoutedPatternIn(db, id, null);

    expect(stored(id)?.pattern).toBeNull();
  });

  test("records no chooser", () => {
    const id = addIssueItem();

    chooseRoutedPatternIn(db, id, null);

    expect(stored(id)?.patternChosenBy).toBeNull();
  });

  test("refuses an item that is not waiting", () => {
    const id = addIssueItem("on_hold");

    expect(() => chooseRoutedPatternIn(db, id, null)).toThrow(
      "could not be marked",
    );
  });
});
