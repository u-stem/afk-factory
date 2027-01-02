import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { IssueClosureStore } from "@/server/application/ports/issue-closure-store";
import type { IssueIntakeStore } from "@/server/application/ports/issue-intake-store";
import { issueCloseStateOf } from "@/server/domain/issue-closure";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { githubIssueClosures } from "@/server/infrastructure/db/schema";
import { createSqliteIssueClosureStore } from "@/server/infrastructure/db/sqlite-issue-closure-store";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const LABELED_AT = new Date("2026-12-09T10:00:00.000Z");
const NOW = new Date("2026-12-09T13:00:00.000Z");
const REQUESTED = new Date("2026-12-11T09:00:00.000Z");
const LATER = new Date("2026-12-11T10:00:00.000Z");

let db: AppDatabase;
let closures: IssueClosureStore;
let intake: IssueIntakeStore;

beforeEach(() => {
  db = openTestDatabase();
  closures = createSqliteIssueClosureStore(db);
  intake = createSqliteIssueIntakeStore(db, () => {});
});

afterEach(() => {
  db.$client.close();
});

function newItem(id: string, source: NewWorkItem["source"]): NewWorkItem {
  return {
    id,
    title: `Title ${id}`,
    kind: "bug",
    description: "",
    productId: null,
    repository: null,
    source,
    status: "todo",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

// Issue から足したタスクを、入力待ちにしておく。完了にするのは、各テストである。
function addIssueItem(id = "item-1", issueId = "I_1") {
  intake.addItem({
    issue: {
      id: issueId,
      repository: "acme/blog",
      repositoryId: "R_1",
      number: 7,
      url: "https://github.com/acme/blog/issues/7",
    },
    item: newItem(id, "github_issue"),
    labeledAt: LABELED_AT,
    at: NOW,
  });
  db.run(sql`UPDATE work_items SET status = 'awaiting_input' WHERE id = ${id}`);
}

function complete(id = "item-1", closeIssue = true) {
  return createSqliteWorkItemRepository(db).finish(
    id,
    "awaiting_input",
    "done",
    {
      at: REQUESTED,
      actor: "human",
      reason: "no_change_needed",
      runId: null,
      closeIssue,
    },
  );
}

describe("finish with closeIssue", () => {
  test("records the plan to close the Issue in the same write as the completion", () => {
    addIssueItem();

    complete();

    expect(closures.findByWorkItem("item-1")).toEqual({
      requestedAt: REQUESTED,
      commentedAt: null,
      closedAt: null,
      gaveUpAt: null,
    });
  });

  test("records no plan when the person chose to keep the Issue open", () => {
    addIssueItem();

    complete("item-1", false);

    expect(closures.findByWorkItem("item-1")).toBeUndefined();
  });

  test("writes nothing for an item that did not come from an Issue", () => {
    createSqliteWorkItemRepository(db).add(newItem("item-2", "ui"));
    db.run(
      sql`UPDATE work_items SET status = 'awaiting_input' WHERE id = 'item-2'`,
    );

    const completed = complete("item-2");

    expect([
      completed,
      db.values(sql`SELECT count(*) FROM github_issue_closures`)[0]?.[0],
    ]).toEqual([true, 0]);
  });

  test("keeps the item out of the items that the Issue watcher cancels", () => {
    addIssueItem();

    complete();

    expect(intake.listUnstartedItems()).toEqual([]);
  });

  test("throws, and writes nothing, for a reason that does not close an Issue", () => {
    addIssueItem();

    expect(() =>
      createSqliteWorkItemRepository(db).finish(
        "item-1",
        "awaiting_input",
        "canceled",
        {
          at: REQUESTED,
          actor: "human",
          reason: "cancel",
          runId: null,
          closeIssue: true,
        },
      ),
    ).toThrow("Status change reason cancel cannot close an Issue");
    expect([
      createSqliteWorkItemRepository(db).findById("item-1")?.status,
      closures.findByWorkItem("item-1"),
    ]).toEqual(["awaiting_input", undefined]);
  });

  test("keeps the record of the Issue, so that the intake does not add it again", () => {
    addIssueItem();

    complete();

    expect(intake.findRecords(["I_1"]).get("I_1")).toMatchObject({
      disposition: "added",
      workItemId: "item-1",
    });
  });
});

describe("request", () => {
  const rows = () => db.select().from(githubIssueClosures).all();
  const REQUESTED_AGAIN = {
    githubNodeId: "I_1",
    requestedAt: LATER,
    commentedAt: null,
    closedAt: null,
    gaveUpAt: null,
    reason: "left_open_after_merge",
    entry: "mcp",
  };

  test("adds a plan to an Issue without one", () => {
    addIssueItem();

    closures.request("I_1", "left_open_after_merge", LATER, "mcp");

    expect(rows()).toEqual([REQUESTED_AGAIN]);
  });

  test("starts a plan that gave up again, with the new time and reason", () => {
    addIssueItem();
    complete();
    closures.markGaveUp("I_1", REQUESTED);

    closures.request("I_1", "left_open_after_merge", LATER, "mcp");

    expect(rows()).toEqual([REQUESTED_AGAIN]);
  });

  test.each([
    ["is not settled", () => {}],
    ["closed the Issue", () => closures.markClosed("I_1", REQUESTED)],
    [
      "closed the Issue and gave up the comment",
      () => {
        closures.markClosed("I_1", REQUESTED);
        closures.markGaveUp("I_1", REQUESTED);
      },
    ],
  ])("does not change a plan that %s", (_case, settle) => {
    addIssueItem();
    complete();
    settle();
    const before = rows();

    closures.request("I_1", "left_open_after_merge", LATER, "mcp");

    expect(rows()).toEqual(before);
  });
});

describe("listPending", () => {
  test("gives the closures that are not settled, with the number of the work item", () => {
    addIssueItem();
    complete();

    expect(closures.listPending()).toEqual([
      {
        issueId: "I_1",
        repository: "acme/blog",
        number: 7,
        workItemNumber: 1,
        requestedAt: REQUESTED,
        closedAt: null,
        commentedAt: null,
        reason: "no_change_needed",
        inTrash: false,
      },
    ]);
  });

  test("gives the reason of the completion, even for an item that was split", () => {
    addIssueItem();
    // 分けた後に中止し、やり直して、変更不要で完了にした親である。分割の行は残っている。
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: "item-1",
      attempt: 1,
      repository: "acme/blog",
      branch: "feature/afk-1",
      startedAt: NOW,
    });
    db.run(
      sql`INSERT INTO work_item_splits (parent_id, run_id, approved_digest, created_at) VALUES ('item-1', 'run-1', 'digest-1', ${NOW.getTime()})`,
    );
    complete();

    expect(closures.listPending().map((closure) => closure.reason)).toEqual([
      "no_change_needed",
    ]);
  });

  test("throws for a reason that it does not know", () => {
    addIssueItem();
    complete();
    db.run(sql`UPDATE github_issue_closures SET reason = 'unknown'`);

    expect(() => closures.listPending()).toThrow(
      "Issue closure I_1 has an unknown reason unknown",
    );
  });

  test("gives them in the order that the people chose, then by Issue id", () => {
    addIssueItem("item-1", "I_b");
    addIssueItem("item-2", "I_a");
    complete("item-1");
    complete("item-2");

    expect(closures.listPending().map((closure) => closure.issueId)).toEqual([
      "I_a",
      "I_b",
    ]);
  });

  test("keeps a closure that closed and has the comment left, with the time of the close", () => {
    addIssueItem();
    complete();
    closures.markClosed("I_1", LATER);

    expect(closures.listPending()[0]?.closedAt).toEqual(LATER);
  });

  test("leaves out a closure that closed and wrote the comment", () => {
    addIssueItem();
    complete();
    closures.markClosed("I_1", LATER);
    closures.markCommented("I_1", LATER);

    expect(closures.listPending()).toEqual([]);
  });

  test("leaves out a closure of an Issue that was closed from the start", () => {
    addIssueItem();
    complete();
    closures.markClosedByOther("I_1", LATER);

    expect(closures.listPending()).toEqual([]);
  });

  test("marks the closure of an item in the trash, and no longer once it is restored", () => {
    addIssueItem();
    complete();
    db.run(sql`UPDATE work_items SET deleted_at = ${LATER.getTime()}`);
    const inTrash = closures.listPending()[0]?.inTrash;
    db.run(sql`UPDATE work_items SET deleted_at = NULL`);

    expect([inTrash, closures.listPending()[0]?.inTrash]).toEqual([
      true,
      false,
    ]);
  });

  test("leaves out a closure that gave up", () => {
    addIssueItem();
    complete();
    closures.markGaveUp("I_1", LATER);

    expect(closures.listPending()).toEqual([]);
  });

  test("keeps a closure that only wrote the comment, with the time of it", () => {
    addIssueItem();
    complete();
    closures.markCommented("I_1", LATER);

    expect(closures.listPending()[0]?.commentedAt).toEqual(LATER);
  });

  test("gives a closure of a work item that was purged, without the number", () => {
    addIssueItem();
    complete();
    db.run(sql`UPDATE github_issues SET work_item_id = NULL`);

    expect(closures.listPending()).toEqual([
      {
        issueId: "I_1",
        repository: "acme/blog",
        number: 7,
        workItemNumber: null,
        requestedAt: REQUESTED,
        closedAt: null,
        commentedAt: null,
        reason: "no_change_needed",
        inTrash: false,
      },
    ]);
  });

  test("lets a closure of a work item that was purged give up", () => {
    addIssueItem();
    complete();
    db.run(sql`UPDATE github_issues SET work_item_id = NULL`);
    closures.markGaveUp("I_1", LATER);

    expect(closures.listPending()).toEqual([]);
  });
});

describe("the records of what is done", () => {
  test("does not write the time of the comment twice", () => {
    addIssueItem();
    complete();
    closures.markCommented("I_1", LATER);

    closures.markCommented("I_1", new Date(LATER.getTime() + 1));

    expect(closures.findByWorkItem("item-1")?.commentedAt).toEqual(LATER);
  });

  test("does not write the time of the close twice", () => {
    addIssueItem();
    complete();
    closures.markClosed("I_1", LATER);

    closures.markClosed("I_1", new Date(LATER.getTime() + 1));

    expect(closures.findByWorkItem("item-1")?.closedAt).toEqual(LATER);
  });

  test("writes the time of giving up for a closure that closed and has the comment left", () => {
    addIssueItem();
    complete();
    closures.markClosed("I_1", LATER);

    closures.markGaveUp("I_1", LATER);

    expect(closures.findByWorkItem("item-1")?.gaveUpAt).toEqual(LATER);
  });

  test("keeps the state closed for a closure that gave up the comment", () => {
    addIssueItem();
    complete();
    closures.markClosed("I_1", LATER);
    closures.markGaveUp("I_1", LATER);

    expect(issueCloseStateOf(closures.findByWorkItem("item-1"))).toBe("closed");
  });

  test("does not say that a closure that closed and wrote the comment gave up", () => {
    addIssueItem();
    complete();
    closures.markClosed("I_1", LATER);
    closures.markCommented("I_1", LATER);

    closures.markGaveUp("I_1", LATER);

    expect(closures.findByWorkItem("item-1")?.gaveUpAt).toBeNull();
  });

  test("writes the time of the close and of the comment together for an Issue that was closed from the start", () => {
    addIssueItem();
    complete();

    closures.markClosedByOther("I_1", LATER);

    expect(closures.findByWorkItem("item-1")).toEqual(
      expect.objectContaining({
        closedAt: LATER,
        commentedAt: LATER,
      }),
    );
  });

  test("does not write the time of the close by another over the time of a close", () => {
    addIssueItem();
    complete();
    closures.markClosed("I_1", LATER);

    closures.markClosedByOther("I_1", new Date(LATER.getTime() + 1));

    expect(closures.findByWorkItem("item-1")?.closedAt).toEqual(LATER);
  });

  test("does not write the time of giving up twice", () => {
    addIssueItem();
    complete();
    closures.markGaveUp("I_1", LATER);

    closures.markGaveUp("I_1", new Date(LATER.getTime() + 1));

    expect(closures.findByWorkItem("item-1")?.gaveUpAt).toEqual(LATER);
  });
});
