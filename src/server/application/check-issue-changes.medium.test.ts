import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { createAcknowledgeIssueChanges } from "@/server/application/acknowledge-issue-changes";
import { createCheckIssueChanges } from "@/server/application/check-issue-changes";
import type { IssueChangeFacts } from "@/server/application/ports/github-issues";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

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
  db = openTestDatabase();
  createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
    { issueIntake: true },
    "api",
  );
  facts = { bodyEditedAt: null, commentTimes: [] };
  asked = 0;
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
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
    settings: createSqliteFactorySettingsRepository(db, { clock: systemClock }),
    store: store(),
    github: {
      readIssueChanges: async (requests) => {
        asked += 1;
        return {
          ok: true,
          value: new Map(requests.map((request) => [request.id, facts])),
        };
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
    createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
      { issueIntake: false },
      "api",
    );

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
  let rounds: number;
  beforeEach(() => {
    rounds = 0;
  });
  const acknowledge = (seenAt: Date) =>
    createAcknowledgeIssueChanges({
      workItems: createSqliteWorkItemRepository(db),
      issues: store(),
      requestRound: () => {
        rounds += 1;
      },
    })("item-1", { seenAt });

  test("clears them when the person saw all of them", async () => {
    facts = { bodyEditedAt: EDITED, commentTimes: [COMMENTED] };
    await round()();

    acknowledge(COMMENTED);

    expect(store().findChanges("item-1")).toBeNull();
  });

  test("keeps them cleared in the next round, while GitHub says the same", async () => {
    facts = { bodyEditedAt: EDITED, commentTimes: [COMMENTED] };
    await round()();
    acknowledge(COMMENTED);

    await round()();

    expect(store().findChanges("item-1")).toBeNull();
  });

  test("does not clear what the person did not see, and counts it again in the next round", async () => {
    facts = { bodyEditedAt: EDITED, commentTimes: [COMMENTED] };
    await round()();
    // 画面は、見つけた変化を見せた。その後の回が、もう1件見つけた。人は、古い画面で押した。
    facts = {
      bodyEditedAt: EDITED,
      commentTimes: [COMMENTED, LATE_COMMENT],
    };
    await round()();
    acknowledge(COMMENTED);

    await round()();

    expect(store().findChanges("item-1")).toEqual({
      bodyEditedAt: null,
      newComments: 1,
      latestCommentAt: LATE_COMMENT,
    });
  });

  test("asks for a round when it did not clear what the person did not see", async () => {
    facts = { bodyEditedAt: EDITED, commentTimes: [COMMENTED, LATE_COMMENT] };
    await round()();

    acknowledge(COMMENTED);

    expect(rounds).toBe(1);
  });

  test("finds a later edit again", async () => {
    facts = { bodyEditedAt: EDITED, commentTimes: [] };
    await round()();
    acknowledge(EDITED);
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
