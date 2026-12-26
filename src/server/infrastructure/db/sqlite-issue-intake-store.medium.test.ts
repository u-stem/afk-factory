import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type {
  IssueIntakeStore,
  IssueLocation,
} from "@/server/application/ports/issue-intake-store";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const LABELED_AT = new Date("2026-12-09T10:00:00.000Z");
const LATER_LABELED_AT = new Date("2026-12-09T12:00:00.000Z");
const NOW = new Date("2026-12-09T13:00:00.000Z");
const LATER = new Date("2026-12-09T14:00:00.000Z");

let db: AppDatabase;
let store: IssueIntakeStore;
let reports: string[];

beforeEach(() => {
  db = openTestDatabase();
  reports = [];
  store = createSqliteIssueIntakeStore(db, (message) => reports.push(message));
  // Issue のリポジトリは、生きているプロダクトに、同じ GitHub の ID で登録してある。
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({ id: "p1", name: "Blog", createdAt: NOW, updatedAt: NOW });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/blog",
    githubId: "R_1",
    createdAt: NOW,
  });
});

afterEach(() => {
  db.$client.close();
});

function issue(id = "I_1", overrides: Partial<IssueLocation> = {}) {
  return {
    id,
    repository: "acme/blog",
    repositoryId: "R_1",
    number: 7,
    url: `https://github.com/acme/blog/issues/7`,
    ...overrides,
  };
}

function item(id = "item-1", overrides: Partial<NewWorkItem> = {}) {
  return {
    id,
    title: "Add search",
    kind: "feature",
    description: "Search the posts.",
    productId: null,
    repository: null,
    source: "github_issue",
    status: "todo",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  } satisfies NewWorkItem;
}

function add(
  overrides: { issue?: IssueLocation; item?: NewWorkItem; at?: Date } = {},
) {
  return store.addItem({
    issue: overrides.issue ?? issue(),
    item: overrides.item ?? item(),
    labeledAt: LABELED_AT,
    at: overrides.at ?? NOW,
  });
}

function itemCount(): unknown {
  return db.values(sql`SELECT count(*) FROM work_items`)[0]?.[0];
}

describe("addItem", () => {
  test("adds the work item with the origin of the Issue", () => {
    add();

    expect(
      db.values(sql`SELECT id, source, status, title FROM work_items`),
    ).toEqual([["item-1", "github_issue", "todo", "Add search"]]);
  });

  test("records the Issue as added and ties it to the work item", () => {
    add();

    expect(store.findRecords(["I_1"]).get("I_1")).toEqual({
      disposition: "added",
      declineReason: null,
      labeledAt: LABELED_AT,
      workItemId: "item-1",
    });
  });

  test("keeps where the Issue is for the later steps", () => {
    add();

    expect(
      db.values(
        sql`SELECT repository_full_name, repository_github_id, number, url FROM github_issues`,
      ),
    ).toEqual([
      ["acme/blog", "R_1", 7, "https://github.com/acme/blog/issues/7"],
    ]);
  });

  test("returns added", () => {
    expect(add()).toBe("added");
  });

  test("adds nothing for an Issue that was added before", () => {
    add();

    add({ item: item("item-2") });

    expect(itemCount()).toBe(1);
  });

  test("returns already_added for an Issue that was added before", () => {
    add();

    expect(add({ item: item("item-2") })).toBe("already_added");
  });

  test("keeps the record of an Issue whose work item was deleted for good", () => {
    add();
    db.run(sql`UPDATE github_issues SET work_item_id = NULL`);

    expect(add({ item: item("item-2") })).toBe("already_added");
  });

  test("turns the record of a declined Issue into an added one", () => {
    store.recordDeclined(issue(), {
      reason: "edited_by_other",
      labeledAt: LABELED_AT,
      at: NOW,
      notice: false,
    });

    add({ at: LATER });

    expect(store.findRecords(["I_1"]).get("I_1")).toEqual({
      disposition: "added",
      declineReason: null,
      labeledAt: LABELED_AT,
      workItemId: "item-1",
    });
  });

  test("leaves no work item when the record cannot be written", () => {
    db.run(
      sql`CREATE TRIGGER fail_record BEFORE INSERT ON github_issues BEGIN SELECT RAISE(ABORT, 'no'); END`,
    );

    expect(() => add()).toThrow();
    expect(itemCount()).toBe(0);
  });

  test("leaves no record when the work item cannot be written", () => {
    createSqliteWorkItemRepository(db).add(item("item-1"));

    expect(() => add()).toThrow();
    expect(store.findRecords(["I_1"]).size).toBe(0);
  });

  const IMAGE = {
    id: "image-1",
    mediaType: "image/png",
    data: new Uint8Array([1, 2]),
    createdAt: NOW,
    sourceUrl: "https://user-images.githubusercontent.com/1/a.png",
  } as const;

  function addWithImages() {
    return store.addItem({
      issue: issue(),
      item: item(),
      labeledAt: LABELED_AT,
      at: NOW,
      images: [IMAGE],
      imageFailures: [{ reason: "too_large", count: 2 }],
    });
  }

  function imageRows() {
    return {
      images: db.values(
        sql`SELECT work_item_id, position, source_url, hex(data) FROM work_item_images`,
      ),
      failures: db.values(
        sql`SELECT work_item_id, reason, count FROM work_item_image_failures`,
      ),
    };
  }

  test("keeps the images and the counts of the ones that were not taken", () => {
    addWithImages();

    expect(imageRows()).toEqual({
      images: [["item-1", 0, IMAGE.sourceUrl, "0102"]],
      failures: [["item-1", "too_large", 2]],
    });
  });

  test("leaves no work item and no image when the record cannot be written", () => {
    db.run(
      sql`CREATE TRIGGER fail_record BEFORE INSERT ON github_issues BEGIN SELECT RAISE(ABORT, 'no'); END`,
    );

    expect(() => addWithImages()).toThrow();
    expect({ items: itemCount(), ...imageRows() }).toEqual({
      items: 0,
      images: [],
      failures: [],
    });
  });

  test("numbers the work items one after another", () => {
    add();
    add({ issue: issue("I_2", { number: 8 }), item: item("item-2") });

    expect(
      db.values(sql`SELECT id, number FROM work_items ORDER BY number`),
    ).toEqual([
      ["item-1", 1],
      ["item-2", 2],
    ]);
  });
});

describe("findByWorkItem", () => {
  test("returns the Issue that the work item came from", () => {
    add();

    expect(store.findByWorkItem("item-1")).toEqual(issue());
  });

  test("returns undefined for a work item that did not come from an Issue", () => {
    createSqliteWorkItemRepository(db).add(item("item-9", { source: "ui" }));

    expect(store.findByWorkItem("item-9")).toBeUndefined();
  });

  test("returns undefined once the link was cleared", () => {
    add();
    db.run(sql`UPDATE github_issues SET work_item_id = NULL`);

    expect(store.findByWorkItem("item-1")).toBeUndefined();
  });
});

describe("recordDeclined", () => {
  const decision = {
    reason: "edited_by_other",
    labeledAt: LABELED_AT,
    at: NOW,
    notice: false,
  } as const;

  test("records a declined Issue with the reason", () => {
    store.recordDeclined(issue(), decision);

    expect(store.findRecords(["I_1"]).get("I_1")).toEqual({
      disposition: "declined",
      declineReason: "edited_by_other",
      labeledAt: LABELED_AT,
      workItemId: null,
    });
  });

  test("records that the time of the label event was not known", () => {
    store.recordDeclined(issue(), { ...decision, labeledAt: null });

    expect(store.findRecords(["I_1"]).get("I_1")?.labeledAt).toBeNull();
  });

  test("writes the new reason over an older declined record", () => {
    store.recordDeclined(issue(), decision);

    store.recordDeclined(issue(), {
      reason: "labeled_by_other",
      labeledAt: LATER_LABELED_AT,
      at: LATER,
      notice: false,
    });

    expect(store.findRecords(["I_1"]).get("I_1")).toEqual({
      disposition: "declined",
      declineReason: "labeled_by_other",
      labeledAt: LATER_LABELED_AT,
      workItemId: null,
    });
  });

  test("keeps where the Issue is when it moved", () => {
    store.recordDeclined(issue(), decision);

    store.recordDeclined(issue("I_1", { repository: "acme/news" }), decision);

    expect(
      db.values(sql`SELECT repository_full_name FROM github_issues`),
    ).toEqual([["acme/news"]]);
  });

  test("does not write over an added record", () => {
    add();

    store.recordDeclined(issue(), decision);

    expect(store.findRecords(["I_1"]).get("I_1")?.disposition).toBe("added");
  });
});

describe("findRecords", () => {
  test("returns only the Issues that have a record", () => {
    add();

    expect([...store.findRecords(["I_1", "I_2"]).keys()]).toEqual(["I_1"]);
  });

  test("returns nothing for no ids", () => {
    expect(store.findRecords([]).size).toBe(0);
  });

  test("reads more ids than one query holds", () => {
    add();
    const ids = Array.from({ length: 1200 }, (_, index) => `X_${index}`);

    expect([...store.findRecords([...ids, "I_1"]).keys()]).toEqual(["I_1"]);
  });

  test("throws for a row with a disposition it does not know", () => {
    add();
    db.run(sql`UPDATE github_issues SET disposition = 'pending'`);

    expect(() => store.findRecords(["I_1"])).toThrow(
      "Invalid github issue row I_1: disposition invalid_value",
    );
  });

  test("throws for a row with a decline reason it does not know", () => {
    store.recordDeclined(issue(), {
      reason: "edited_by_other",
      labeledAt: LABELED_AT,
      at: NOW,
      notice: false,
    });
    db.run(sql`UPDATE github_issues SET decline_reason = 'other'`);

    expect(() => store.findRecords(["I_1"])).toThrow(
      "Invalid github issue row I_1: declineReason invalid_value",
    );
  });

  test("throws for a declined row with no reason", () => {
    store.recordDeclined(issue(), {
      reason: "edited_by_other",
      labeledAt: LABELED_AT,
      at: NOW,
      notice: false,
    });
    db.run(sql`UPDATE github_issues SET decline_reason = NULL`);

    expect(() => store.findRecords(["I_1"])).toThrow(
      "Invalid github issue row I_1: declineReason invalid_value",
    );
  });
});

describe("listPendingNotices", () => {
  test("lists an Issue that was added and has no notice yet", () => {
    add();

    expect(store.listPendingNotices()).toEqual([
      {
        kind: "added",
        issueId: "I_1",
        repository: "acme/blog",
        number: 7,
        workItemId: "item-1",
        workItemNumber: 1,
        decidedAt: NOW,
      },
    ]);
  });

  test("lists the oldest decision first", () => {
    add({
      issue: issue("I_2", { number: 8 }),
      item: item("item-2"),
      at: LATER,
    });
    add({ at: NOW });

    expect(store.listPendingNotices().map((notice) => notice.issueId)).toEqual([
      "I_1",
      "I_2",
    ]);
  });

  test("does not list a declined Issue", () => {
    store.recordDeclined(issue(), {
      reason: "edited_by_other",
      labeledAt: LABELED_AT,
      at: NOW,
      notice: false,
    });

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("does not list an Issue whose work item is marked as deleted", () => {
    add();
    createSqliteWorkItemRepository(db).markDeleted("item-1", NOW);

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("does not list an Issue whose work item was deleted for good", () => {
    add();
    db.run(sql`UPDATE github_issues SET work_item_id = NULL`);

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("lists an Issue again when its work item is restored", () => {
    add();
    const workItems = createSqliteWorkItemRepository(db);
    workItems.markDeleted("item-1", NOW);
    workItems.restore("item-1", LATER);

    expect(store.listPendingNotices()).toHaveLength(1);
  });
});

describe("listPendingNotices for a declined Issue", () => {
  const decision = {
    reason: "edited_by_other",
    labeledAt: LABELED_AT,
    at: NOW,
    notice: true,
  } as const;

  test("lists the reason of a declined Issue that was recorded with a notice", () => {
    store.recordDeclined(issue(), decision);

    expect(store.listPendingNotices()).toEqual([
      {
        kind: "declined",
        issueId: "I_1",
        repository: "acme/blog",
        number: 7,
        reason: "edited_by_other",
        decidedAt: NOW,
      },
    ]);
  });

  test("does not list a declined Issue that was recorded without a notice", () => {
    store.recordDeclined(issue(), { ...decision, notice: false });

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("does not list the reason that was told", () => {
    store.recordDeclined(issue(), decision);
    const [notice] = store.listPendingNotices();
    if (notice === undefined) throw new Error("no notice");

    store.markNoticed(notice, LATER);

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("does not list the same reason again when the Issue is declined again", () => {
    store.recordDeclined(issue(), decision);
    const [notice] = store.listPendingNotices();
    if (notice === undefined) throw new Error("no notice");
    store.markNoticed(notice, LATER);

    store.recordDeclined(issue(), {
      ...decision,
      labeledAt: LATER_LABELED_AT,
      at: LATER,
    });

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("does not list a reason that was told before another reason came in between (A, B, A)", () => {
    store.recordDeclined(issue(), decision);
    const [first] = store.listPendingNotices();
    if (first === undefined) throw new Error("no notice");
    store.markNoticed(first, LATER);
    store.recordDeclined(issue(), { ...decision, reason: "title_too_long" });
    const [second] = store.listPendingNotices();
    if (second === undefined) throw new Error("no notice");
    store.markNoticed(second, LATER);

    store.recordDeclined(issue(), decision);

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("does not list a declined Issue that was recorded without a notice", () => {
    store.recordDeclined(issue(), { ...decision, notice: false });

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("lists another reason after a reason was told", () => {
    store.recordDeclined(issue(), decision);
    const [notice] = store.listPendingNotices();
    if (notice === undefined) throw new Error("no notice");
    store.markNoticed(notice, LATER);

    store.recordDeclined(issue(), { ...decision, reason: "title_too_long" });

    expect(store.listPendingNotices().map((pending) => pending.kind)).toEqual([
      "declined",
    ]);
  });

  test("does not list the Issue when it is declined again for a label of another user", () => {
    store.recordDeclined(issue(), decision);

    store.recordDeclined(issue(), {
      ...decision,
      reason: "labeled_by_other",
      notice: false,
    });

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("does not list the declined record of an Issue that was added later", () => {
    store.recordDeclined(issue(), decision);

    add({ at: LATER });

    expect(store.listPendingNotices().map((pending) => pending.kind)).toEqual([
      "added",
    ]);
  });

  test("lists a declined Issue and an added Issue in the order of the decisions", () => {
    add({
      issue: issue("I_2", { number: 8 }),
      item: item("item-2"),
      at: LATER,
    });
    store.recordDeclined(issue("I_1"), decision);

    expect(
      store.listPendingNotices().map((pending) => pending.issueId),
    ).toEqual(["I_1", "I_2"]);
  });

  test("keeps the order of two decisions at the same time by the ID of the Issue", () => {
    store.recordDeclined(issue("I_b"), decision);
    store.recordDeclined(issue("I_a"), decision);

    expect(
      store.listPendingNotices().map((pending) => pending.issueId),
    ).toEqual(["I_a", "I_b"]);
  });

  test("lists the other notices when a stored reason is not known", () => {
    store.recordDeclined(issue("I_1"), decision);
    store.recordDeclined(issue("I_2"), decision);
    db.run(
      sql`UPDATE github_issues SET decline_reason = 'other' WHERE github_node_id = 'I_1'`,
    );

    expect(
      store.listPendingNotices().map((pending) => pending.issueId),
    ).toEqual(["I_2"]);
  });

  test("reports a stored reason that is not known", () => {
    store.recordDeclined(issue(), decision);
    db.run(sql`UPDATE github_issues SET decline_reason = 'other'`);

    store.listPendingNotices();

    expect(reports).toEqual([
      "Invalid github issue row I_1: declineReason invalid_value",
    ]);
  });

  test("reports a stored reason that is not known only once", () => {
    store.recordDeclined(issue(), decision);
    db.run(sql`UPDATE github_issues SET decline_reason = 'other'`);

    store.listPendingNotices();
    store.listPendingNotices();

    expect(reports).toHaveLength(1);
  });

  test("reports the row again after it was repaired and broke again", () => {
    store.recordDeclined(issue(), decision);
    db.run(sql`UPDATE github_issues SET decline_reason = 'other'`);
    store.listPendingNotices();
    db.run(sql`UPDATE github_issues SET decline_reason = 'edited_by_other'`);
    store.listPendingNotices();
    db.run(sql`UPDATE github_issues SET decline_reason = 'other'`);

    store.listPendingNotices();

    expect(reports).toHaveLength(2);
  });

  test("does not record a reason as told when the Issue was declined for another reason while it was written", () => {
    store.recordDeclined(issue(), decision);
    const [notice] = store.listPendingNotices();
    if (notice === undefined) throw new Error("no notice");
    store.recordDeclined(issue(), { ...decision, reason: "title_empty" });

    store.markNoticed(notice, LATER);

    expect(db.values(sql`SELECT count(*) FROM github_issue_notices`)).toEqual([
      [0],
    ]);
  });
});

describe("markNoticed", () => {
  test("stops listing the notice", () => {
    add();
    const [notice] = store.listPendingNotices();
    if (notice === undefined) throw new Error("no notice");

    store.markNoticed(notice, LATER);

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("keeps the time that the notice was settled", () => {
    add();
    const [notice] = store.listPendingNotices();
    if (notice === undefined) throw new Error("no notice");

    store.markNoticed(notice, LATER);

    expect(db.values(sql`SELECT added_notice_at FROM github_issues`)).toEqual([
      [LATER.getTime()],
    ]);
  });
});

describe("markSkipped", () => {
  const decision = {
    reason: "edited_by_other",
    labeledAt: LABELED_AT,
    at: NOW,
    notice: true,
  } as const;

  function firstPending() {
    const [notice] = store.listPendingNotices();
    if (notice === undefined) throw new Error("no notice");
    return notice;
  }

  test("stops listing the notice of an added Issue", () => {
    add();

    store.markSkipped(firstPending(), LATER);

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("keeps the time that the notice of an added Issue was settled", () => {
    add();

    store.markSkipped(firstPending(), LATER);

    expect(db.values(sql`SELECT added_notice_at FROM github_issues`)).toEqual([
      [LATER.getTime()],
    ]);
  });

  test("stops listing the notice of a declined Issue", () => {
    store.recordDeclined(issue(), decision);

    store.markSkipped(firstPending(), LATER);

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("does not record the reason of a declined Issue as told", () => {
    store.recordDeclined(issue(), decision);

    store.markSkipped(firstPending(), LATER);

    expect(db.values(sql`SELECT count(*) FROM github_issue_notices`)).toEqual([
      [0],
    ]);
  });

  test("lists the same reason when the Issue is labeled and declined again with a notice", () => {
    store.recordDeclined(issue(), decision);
    store.markSkipped(firstPending(), LATER);

    store.recordDeclined(issue(), {
      ...decision,
      labeledAt: LATER_LABELED_AT,
      at: LATER,
    });

    expect(store.listPendingNotices().map((pending) => pending.kind)).toEqual([
      "declined",
    ]);
  });

  test("keeps the notice of another reason that came in while it was skipped", () => {
    store.recordDeclined(issue(), decision);
    const notice = firstPending();
    store.recordDeclined(issue(), { ...decision, reason: "title_too_long" });

    store.markSkipped(notice, LATER);

    expect(store.listPendingNotices().map((pending) => pending.kind)).toEqual([
      "declined",
    ]);
  });
});

describe("listUnstartedItems", () => {
  function insertRun(workItemId: string) {
    db.run(
      sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
          VALUES (${`run-of-${workItemId}`}, ${workItemId}, 1, 'acme/blog', 'feature/afk-1', 'preparing', 0, 'failed', 0, 0, 0)`,
    );
  }

  test("lists a waiting work item that came from an Issue", () => {
    add();

    expect(store.listUnstartedItems()).toEqual([
      {
        issueId: "I_1",
        repository: "acme/blog",
        number: 7,
        workItemId: "item-1",
        status: "todo",
      },
    ]);
  });

  test("lists a work item on hold", () => {
    add({ item: item("item-1", { status: "on_hold" }) });

    expect(store.listUnstartedItems().map((entry) => entry.status)).toEqual([
      "on_hold",
    ]);
  });

  test.each([
    "running",
    "paused",
    "in_review",
    "failed",
    "canceled",
    "done",
  ] as const)("does not list a work item that is %s", (status) => {
    add({ item: item("item-1", { status }) });

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("does not list a work item that has a run, also when it is waiting again", () => {
    add();
    insertRun("item-1");

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("does not list a work item that is marked as deleted", () => {
    add();
    createSqliteWorkItemRepository(db).markDeleted("item-1", NOW);

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("does not list the work item of an Issue that was declined", () => {
    store.recordDeclined(issue(), {
      reason: "edited_by_other",
      labeledAt: LABELED_AT,
      at: NOW,
      notice: true,
    });

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("does not list a work item that is not from an Issue", () => {
    createSqliteWorkItemRepository(db).add(item("item-9", { source: "ui" }));

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("does not list a work item that was canceled because its Issue was closed, also when it is waiting again", () => {
    add();
    const workItems = createSqliteWorkItemRepository(db);
    workItems.finish("item-1", "todo", "canceled", {
      at: LATER,
      actor: "factory",
      reason: "issue_closed",
      runId: null,
    });
    workItems.setStatus("item-1", "canceled", "todo", {
      at: LATER,
      actor: "human",
      reason: "retry",
      runId: null,
    });

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("lists a work item that a person canceled and retried before it started", () => {
    add();
    const workItems = createSqliteWorkItemRepository(db);
    workItems.setStatus("item-1", "todo", "on_hold", {
      at: LATER,
      actor: "human",
      reason: "hold",
      runId: null,
    });

    expect(store.listUnstartedItems()).toHaveLength(1);
  });

  test("lists in the order of the work items", () => {
    add({ issue: issue("I_2", { number: 8 }), item: item("item-2") });
    add({ item: item("item-1", { status: "on_hold" }) });
    db.run(sql`UPDATE work_items SET position = 5 WHERE id = 'item-1'`);

    expect(store.listUnstartedItems().map((entry) => entry.workItemId)).toEqual(
      ["item-2", "item-1"],
    );
  });

  test("lists work items at the same position by their IDs", () => {
    add({ issue: issue("I_2", { number: 8 }), item: item("item-b") });
    add({ item: item("item-a") });
    db.run(sql`UPDATE work_items SET position = 0`);

    expect(store.listUnstartedItems().map((entry) => entry.workItemId)).toEqual(
      ["item-a", "item-b"],
    );
  });
});

describe("wasCanceledForClosedIssue", () => {
  const workItems = () => createSqliteWorkItemRepository(db);

  function cancel(reason: "issue_closed" | "cancel") {
    workItems().finish("item-1", "todo", "canceled", {
      at: LATER,
      actor: reason === "issue_closed" ? "factory" : "human",
      reason,
      runId: null,
    });
  }

  test("is true for a work item that was canceled because its Issue was closed", () => {
    add();
    cancel("issue_closed");

    expect(store.wasCanceledForClosedIssue("item-1")).toBe(true);
  });

  test("is false for a work item that a person canceled", () => {
    add();
    cancel("cancel");

    expect(store.wasCanceledForClosedIssue("item-1")).toBe(false);
  });

  test("is false for a work item that was never canceled", () => {
    add();

    expect(store.wasCanceledForClosedIssue("item-1")).toBe(false);
  });

  test("is false for a work item that is not there", () => {
    expect(store.wasCanceledForClosedIssue("missing")).toBe(false);
  });

  test("looks at the last time that the work item was canceled", () => {
    add();
    cancel("issue_closed");
    workItems().setStatus("item-1", "canceled", "todo", {
      at: LATER,
      actor: "human",
      reason: "retry",
      runId: null,
    });
    cancel("cancel");

    expect(store.wasCanceledForClosedIssue("item-1")).toBe(false);
  });
});

describe("listChangeWatchItems", () => {
  test("lists a work item from an Issue, starting from when it was added", () => {
    add();

    expect(store.listChangeWatchItems()).toEqual([
      {
        issueId: "I_1",
        repository: "acme/blog",
        number: 7,
        workItemId: "item-1",
        since: NOW,
      },
    ]);
  });

  test.each([
    "todo",
    "on_hold",
    "running",
    "paused",
    "awaiting_input",
    "in_review",
    "reported",
    "failed",
  ] as const)("lists a work item that is %s", (status) => {
    add({ item: item("item-1", { status }) });

    expect(store.listChangeWatchItems()).toHaveLength(1);
  });

  test.each(["done", "canceled", "merge_checking"] as const)(
    "does not list a work item that is %s",
    (status) => {
      add({ item: item("item-1", { status }) });

      expect(store.listChangeWatchItems()).toEqual([]);
    },
  );

  test("lists a work item that has a run, unlike the waiting ones", () => {
    add({ item: item("item-1", { status: "in_review" }) });
    db.run(
      sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
          VALUES ('run-1', 'item-1', 1, 'acme/blog', 'feature/afk-1', 'preparing', 0, 'failed', 0, 0, 0)`,
    );

    expect(store.listChangeWatchItems()).toHaveLength(1);
  });

  test("does not list a work item that is marked as deleted", () => {
    add();
    createSqliteWorkItemRepository(db).markDeleted("item-1", NOW);

    expect(store.listChangeWatchItems()).toEqual([]);
  });

  test("does not list the Issue that was declined", () => {
    store.recordDeclined(issue(), {
      reason: "edited_by_other",
      labeledAt: LABELED_AT,
      at: NOW,
      notice: true,
    });

    expect(store.listChangeWatchItems()).toEqual([]);
  });

  test("does not list a work item that is not from an Issue", () => {
    createSqliteWorkItemRepository(db).add(item("item-1", { source: "ui" }));

    expect(store.listChangeWatchItems()).toEqual([]);
  });

  test("does not list a work item after its repository was removed", () => {
    add();
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).removeRepository("p1", "r1", true);

    expect(store.listChangeWatchItems()).toEqual([]);
  });

  test("lists the work items in the order of their IDs", () => {
    add({ issue: issue("I_2"), item: item("item-b") });
    add({ issue: issue("I_1"), item: item("item-a") });

    expect(
      store.listChangeWatchItems().map((entry) => entry.workItemId),
    ).toEqual(["item-a", "item-b"]);
  });
});

describe("recordChanges, findChanges and acknowledgeChanges", () => {
  const AFTER_ALL = new Date("2026-12-09T17:00:00.000Z");
  const BEFORE_ADDED = new Date("2026-12-09T12:00:00.000Z");
  const BEFORE_EDIT = new Date("2026-12-09T14:30:00.000Z");
  const EDITED = new Date("2026-12-09T15:00:00.000Z");
  const COMMENTED = new Date("2026-12-09T16:00:00.000Z");
  const changes = {
    bodyEditedAt: EDITED,
    newComments: 2,
    latestCommentAt: COMMENTED,
  };
  const none = { bodyEditedAt: null, newComments: 0, latestCommentAt: null };

  test("finds nothing for a work item that has no recorded change", () => {
    add();

    expect(store.findChanges("item-1")).toBeNull();
  });

  test("finds the recorded change", () => {
    add();
    store.recordChanges("item-1", changes);

    expect(store.findChanges("item-1")).toEqual(changes);
  });

  test("overwrites the recorded change with what is seen now", () => {
    add();
    store.recordChanges("item-1", changes);
    store.recordChanges("item-1", {
      bodyEditedAt: null,
      newComments: 1,
      latestCommentAt: EDITED,
    });

    expect(store.findChanges("item-1")).toEqual({
      bodyEditedAt: null,
      newComments: 1,
      latestCommentAt: EDITED,
    });
  });

  test("clears the recorded change when nothing is seen any more", () => {
    add();
    store.recordChanges("item-1", changes);
    store.recordChanges("item-1", none);

    expect(store.findChanges("item-1")).toBeNull();
  });

  test("finds nothing for a work item that is not from an Issue", () => {
    createSqliteWorkItemRepository(db).add(item("item-1", { source: "ui" }));
    store.recordChanges("item-1", changes);

    expect(store.findChanges("item-1")).toBeNull();
  });

  test("does not move the starting point when it records a change", () => {
    add();
    store.recordChanges("item-1", changes);

    expect(store.listChangeWatchItems()[0]?.since).toEqual(NOW);
  });

  test("moves the starting point to the latest change when the caller saw it", () => {
    add();
    store.recordChanges("item-1", changes);
    store.acknowledgeChanges("item-1", COMMENTED);

    expect(store.listChangeWatchItems()[0]?.since).toEqual(COMMENTED);
  });

  test("moves the starting point to the edit when the edit is the latest", () => {
    add();
    store.recordChanges("item-1", { ...changes, latestCommentAt: BEFORE_EDIT });
    store.acknowledgeChanges("item-1", EDITED);

    expect(store.listChangeWatchItems()[0]?.since).toEqual(EDITED);
  });

  test("clears the recorded change when the caller saw all of it", () => {
    add();
    store.recordChanges("item-1", changes);
    store.acknowledgeChanges("item-1", COMMENTED);

    expect(store.findChanges("item-1")).toBeNull();
  });

  test("returns cleared when the caller saw all of it", () => {
    add();
    store.recordChanges("item-1", changes);

    expect(store.acknowledgeChanges("item-1", COMMENTED)).toBe("cleared");
  });

  test("does not go beyond the latest change when the caller gives a later time", () => {
    add();
    store.recordChanges("item-1", changes);
    store.acknowledgeChanges("item-1", AFTER_ALL);

    expect(store.listChangeWatchItems()[0]?.since).toEqual(COMMENTED);
  });

  test("moves the starting point only to what the caller saw when something newer was found", () => {
    add();
    store.recordChanges("item-1", changes);
    store.acknowledgeChanges("item-1", EDITED);

    expect(store.listChangeWatchItems()[0]?.since).toEqual(EDITED);
  });

  test("keeps the recorded change when something newer than what the caller saw was found", () => {
    add();
    store.recordChanges("item-1", changes);
    store.acknowledgeChanges("item-1", EDITED);

    expect(store.findChanges("item-1")).toEqual(changes);
  });

  test("returns kept when something newer than what the caller saw was found", () => {
    add();
    store.recordChanges("item-1", changes);

    expect(store.acknowledgeChanges("item-1", EDITED)).toBe("kept");
  });

  test("does not move the starting point back when the caller saw less than the starting point", () => {
    add();
    store.recordChanges("item-1", changes);
    store.acknowledgeChanges("item-1", EDITED);
    store.acknowledgeChanges("item-1", BEFORE_EDIT);

    expect(store.listChangeWatchItems()[0]?.since).toEqual(EDITED);
  });

  test("does not move the starting point before when the item was added", () => {
    add();
    store.recordChanges("item-1", changes);
    store.acknowledgeChanges("item-1", BEFORE_ADDED);

    expect(store.listChangeWatchItems()[0]?.since).toEqual(NOW);
  });

  test("returns nothing and changes nothing when nothing is recorded", () => {
    add();

    expect([
      store.acknowledgeChanges("item-1", COMMENTED),
      store.listChangeWatchItems()[0]?.since,
    ]).toEqual(["nothing", NOW]);
  });

  test("keeps the starting point when the recorded change has no time", () => {
    add();
    store.recordChanges("item-1", { ...none, newComments: 1 });
    store.acknowledgeChanges("item-1", COMMENTED);

    expect(store.listChangeWatchItems()[0]?.since).toEqual(NOW);
  });

  test("returns nothing for a work item that is not there", () => {
    expect(store.acknowledgeChanges("missing", COMMENTED)).toBe("nothing");
  });

  test("returns nothing for a work item that is not from an Issue", () => {
    createSqliteWorkItemRepository(db).add(item("item-1", { source: "ui" }));

    expect(store.acknowledgeChanges("item-1", COMMENTED)).toBe("nothing");
  });
});

describe("listChanges", () => {
  const EDITED = new Date("2026-12-09T15:00:00.000Z");
  const COMMENTED = new Date("2026-12-09T16:00:00.000Z");
  const changes = {
    bodyEditedAt: EDITED,
    newComments: 2,
    latestCommentAt: COMMENTED,
  };
  const none = { bodyEditedAt: null, newComments: 0, latestCommentAt: null };

  test("lists the recorded change by work item", () => {
    add();
    store.recordChanges("item-1", changes);

    expect(store.listChanges()).toEqual(
      new Map([["item-1", { ...changes, since: NOW }]]),
    );
  });

  test("gives the time it was added as the starting point before any acknowledge", () => {
    add();
    store.recordChanges("item-1", changes);

    expect(store.listChanges().get("item-1")?.since).toEqual(NOW);
  });

  test("moves the starting point when the change was acknowledged in part", () => {
    add();
    store.recordChanges("item-1", changes);
    store.acknowledgeChanges("item-1", EDITED);

    expect(store.listChanges().get("item-1")?.since).toEqual(EDITED);
  });

  test("moves the starting point after an acknowledge, once a new change is recorded", () => {
    add();
    store.recordChanges("item-1", changes);
    store.acknowledgeChanges("item-1", COMMENTED);
    store.recordChanges("item-1", {
      bodyEditedAt: null,
      newComments: 1,
      latestCommentAt: new Date("2026-12-09T18:00:00.000Z"),
    });

    expect(store.listChanges().get("item-1")?.since).toEqual(COMMENTED);
  });

  test("keeps the starting point while more changes arrive before an acknowledge", () => {
    add();
    store.recordChanges("item-1", changes);
    store.recordChanges("item-1", { ...changes, newComments: 5 });

    expect(store.listChanges().get("item-1")?.since).toEqual(NOW);
  });

  test("lists nothing when no change is recorded", () => {
    add();

    expect(store.listChanges().size).toBe(0);
  });

  test("lists nothing after the change was acknowledged", () => {
    add();
    store.recordChanges("item-1", changes);
    store.acknowledgeChanges("item-1", COMMENTED);

    expect(store.listChanges().size).toBe(0);
  });

  test("lists nothing after the change is gone from the Issue", () => {
    add();
    store.recordChanges("item-1", changes);
    store.recordChanges("item-1", none);

    expect(store.listChanges().size).toBe(0);
  });

  test("lists a change that has comments only", () => {
    add();
    store.recordChanges("item-1", {
      bodyEditedAt: null,
      newComments: 1,
      latestCommentAt: COMMENTED,
    });

    expect(store.listChanges().get("item-1")?.newComments).toBe(1);
  });

  test.each(["done", "canceled", "merge_checking"] as const)(
    "does not list a work item that is %s",
    (status) => {
      add({ item: item("item-1", { status }) });
      store.recordChanges("item-1", changes);

      expect(store.listChanges().size).toBe(0);
    },
  );

  test("does not list a work item that is marked as deleted", () => {
    add();
    store.recordChanges("item-1", changes);
    createSqliteWorkItemRepository(db).markDeleted("item-1", NOW);

    expect(store.listChanges().size).toBe(0);
  });

  test("does not list a work item that is not from an Issue", () => {
    createSqliteWorkItemRepository(db).add(item("item-1", { source: "ui" }));
    store.recordChanges("item-1", changes);

    expect(store.listChanges().size).toBe(0);
  });

  test("lists the work items in the order of their numbers", () => {
    add({ issue: issue("I_1"), item: item("item-b") });
    add({ issue: issue("I_2"), item: item("item-a") });
    store.recordChanges("item-a", changes);
    store.recordChanges("item-b", changes);

    expect([...store.listChanges().keys()]).toEqual(["item-b", "item-a"]);
  });
});

describe("the repositories that are registered", () => {
  const products = () =>
    createSqliteProductRepository(db, { clock: systemClock, entry: "api" });
  const decision = {
    reason: "edited_by_other",
    labeledAt: LABELED_AT,
    at: NOW,
    notice: true,
  } as const;

  test("lets the notice of an added Issue through while its repository is registered", () => {
    add();

    expect(store.listPendingNotices()).toHaveLength(1);
  });

  test("keeps back the notice of an added Issue after its repository was removed", () => {
    add();
    products().removeRepository("p1", "r1", true);

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("keeps back the notice of a declined Issue after its repository was removed", () => {
    store.recordDeclined(issue(), decision);
    products().removeRepository("p1", "r1", true);

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("keeps back the notices of an Issue whose product was deleted", () => {
    add();
    products().markDeleted("p1", LATER);

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("keeps back the notices of an Issue whose repository was registered again under another ID", () => {
    add();
    products().removeRepository("p1", "r1", true);
    products().addRepository({
      id: "r2",
      productId: "p1",
      fullName: "acme/blog",
      githubId: "R_other",
      createdAt: NOW,
    });

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("keeps back the notices of an Issue whose registered repository has no ID", () => {
    add();
    products().removeRepository("p1", "r1", true);
    products().addRepository({
      id: "r2",
      productId: "p1",
      fullName: "acme/blog",
      githubId: null,
      createdAt: NOW,
    });

    expect(store.listPendingNotices()).toEqual([]);
  });

  test("lets a work item that has not started through while its repository is registered", () => {
    add();

    expect(store.listUnstartedItems()).toHaveLength(1);
  });

  test("keeps back a work item that has not started after its repository was removed", () => {
    add();
    products().removeRepository("p1", "r1", true);

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("keeps back a work item that has not started after its product was deleted", () => {
    add();
    products().markDeleted("p1", LATER);

    expect(store.listUnstartedItems()).toEqual([]);
  });
});
