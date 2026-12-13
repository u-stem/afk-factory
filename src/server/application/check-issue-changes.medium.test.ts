import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { createAcknowledgeIssueChanges } from "@/server/application/acknowledge-issue-changes";
import { createCheckIssueChanges } from "@/server/application/check-issue-changes";
import type { IssueChangeFacts } from "@/server/application/ports/github-issues";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const ADDED = new Date("2026-12-09T13:00:00.000Z");
const BEFORE = new Date("2026-12-09T12:00:00.000Z");
const EDITED = new Date("2026-12-10T09:00:00.000Z");
const COMMENTED = new Date("2026-12-10T10:00:00.000Z");
const LATE_COMMENT = new Date("2026-12-10T11:00:00.000Z");
const ISSUE = {
  id: "I_1",
  repository: "acme/blog",
  repositoryId: "R_1",
  number: 7,
  url: "https://github.com/acme/blog/issues/7",
};

let db: AppDatabase;
let facts: IssueChangeFacts;
let asked: number;

beforeEach(() => {
  db = openDatabase(":memory:");
  createSqliteFactorySettingsRepository(db).update({ issueIntake: true });
  facts = { bodyEditedAt: null, commentTimes: [] };
  asked = 0;
  const products = createSqliteProductRepository(db);
  products.add({ id: "p1", name: "Blog", createdAt: ADDED, updatedAt: ADDED });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: ISSUE.repository,
    githubId: ISSUE.repositoryId,
    createdAt: ADDED,
  });
  createSqliteIssueIntakeStore(db, () => {}).addItem({
    item: {
      id: "item-1",
      title: "Add search",
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
      source: "github_issue",
      status: "todo",
      createdAt: ADDED,
      updatedAt: ADDED,
    },
    issue: ISSUE,
    labeledAt: ADDED,
    at: ADDED,
  });
});

afterEach(() => {
  db.$client.close();
});

const store = () => createSqliteIssueIntakeStore(db, () => {});

function round() {
  return createCheckIssueChanges({
    settings: createSqliteFactorySettingsRepository(db),
    store: store(),
    github: {
      readIssueChanges: async (ids) => {
        asked += 1;
        return { ok: true, value: new Map(ids.map((id) => [id, facts])) };
      },
    },
    log: () => undefined,
    onError: () => undefined,
  });
}

describe("the changes of the Issue of a work item", () => {
  test("are found for an edit after the item was added", async () => {
    facts = { bodyEditedAt: EDITED, commentTimes: [] };

    await round()();

    expect(store().findChanges("item-1")).toEqual({
      bodyEditedAt: EDITED,
      newComments: 0,
      latestCommentAt: null,
    });
  });

  test("are not found for an edit before the item was added", async () => {
    facts = { bodyEditedAt: BEFORE, commentTimes: [BEFORE] };

    await round()();

    expect(store().findChanges("item-1")).toBeNull();
  });

  test("are not looked at when the Issue intake is off", async () => {
    createSqliteFactorySettingsRepository(db).update({ issueIntake: false });

    await round()();

    expect(asked).toBe(0);
  });

  test("are not looked at once the work item is done", async () => {
    createSqliteWorkItemRepository(db).finish("item-1", "todo", "done", {
      at: EDITED,
      actor: "human",
      reason: "no_change_needed",
      runId: null,
    });

    await round()();

    expect(asked).toBe(0);
  });
});

describe("acknowledging the changes", () => {
  const acknowledge = () =>
    createAcknowledgeIssueChanges({
      workItems: createSqliteWorkItemRepository(db),
      issues: store(),
    });

  test("clears them", async () => {
    facts = { bodyEditedAt: EDITED, commentTimes: [COMMENTED] };
    await round()();

    acknowledge()("item-1");

    expect(store().findChanges("item-1")).toBeNull();
  });

  test("keeps them cleared in the next round, while GitHub says the same", async () => {
    facts = { bodyEditedAt: EDITED, commentTimes: [COMMENTED] };
    await round()();
    acknowledge()("item-1");

    await round()();

    expect(store().findChanges("item-1")).toBeNull();
  });

  test("does not lose a comment that came after it was found", async () => {
    facts = { bodyEditedAt: EDITED, commentTimes: [COMMENTED] };
    await round()();
    // 見つけた後、確認済みにする前に、もう1件付いた。まだ回は流れていない。
    facts = {
      bodyEditedAt: EDITED,
      commentTimes: [COMMENTED, LATE_COMMENT],
    };
    acknowledge()("item-1");

    await round()();

    expect(store().findChanges("item-1")).toEqual({
      bodyEditedAt: null,
      newComments: 1,
      latestCommentAt: LATE_COMMENT,
    });
  });

  test("finds a later edit again", async () => {
    facts = { bodyEditedAt: EDITED, commentTimes: [] };
    await round()();
    acknowledge()("item-1");
    facts = { bodyEditedAt: LATE_COMMENT, commentTimes: [] };

    await round()();

    expect(store().findChanges("item-1")?.bodyEditedAt).toEqual(LATE_COMMENT);
  });

  test("lowers the count when a comment is deleted", async () => {
    facts = { bodyEditedAt: null, commentTimes: [EDITED, COMMENTED] };
    await round()();
    facts = { bodyEditedAt: null, commentTimes: [EDITED] };

    await round()();

    expect(store().findChanges("item-1")?.newComments).toBe(1);
  });
});
