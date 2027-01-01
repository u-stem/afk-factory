import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import type { NewWorkItem } from "@/server/domain/work-item";
import { predecessorsMerged } from "@/server/domain/work-item-split";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteIssueClosureStore } from "@/server/infrastructure/db/sqlite-issue-closure-store";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { createSqliteWorkItemSplitRepository } from "@/server/infrastructure/db/sqlite-work-item-split-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const NOW = new Date("2026-12-21T09:00:00.000Z");
const LATER = new Date("2026-12-21T10:00:00.000Z");

let db: AppDatabase;
let items: WorkItemRepository;
let splits: WorkItemSplitRepository;

function newItem(id: string, source: NewWorkItem["source"]): NewWorkItem {
  return {
    id,
    title: `Title ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    source,
    status: "todo",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

beforeEach(() => {
  db = openTestDatabase();
  items = createSqliteWorkItemRepository(db);
  splits = createSqliteWorkItemSplitRepository(db);
  createSqliteIssueIntakeStore(db, () => {}).addItem({
    issue: {
      id: "I_1",
      repository: "acme/blog",
      repositoryId: "R_1",
      number: 7,
      url: "https://github.com/acme/blog/issues/7",
    },
    item: newItem("parent", "github_issue"),
    labeledAt: NOW,
    at: NOW,
  });
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "parent",
    attempt: 1,
    repository: "acme/blog",
    branch: "feature/afk-1",
    startedAt: NOW,
  });
  db.run(sql`UPDATE work_items SET status = 'paused' WHERE id = 'parent'`);
  db.run(
    sql`UPDATE runs SET result = 'paused', pause_reason = 'design_review' WHERE id = 'run-1'`,
  );
  db.run(
    sql`INSERT INTO run_designs (run_id, design, digest, cost_usd, active_ms, created_at) VALUES ('run-1', '{}', 'digest-1', 0, 0, ${NOW.getTime()})`,
  );
});

afterEach(() => {
  db.$client.close();
});

function approve(requirements?: {
  readonly runId: string;
  readonly digest: string;
}) {
  return items.approveSplit({
    parentId: "parent",
    children: [
      {
        item: newItem("child-1", "ui"),
        order: 1,
        dependsOn: [],
        criteria: [1],
      },
      {
        item: newItem("child-2", "ui"),
        order: 2,
        dependsOn: [1],
        criteria: [2, 3],
      },
    ],
    change: {
      at: NOW,
      actor: "human",
      reason: "design_split",
      runId: "run-1",
      approval: {
        document: "design",
        digest: "digest-1",
        entry: "mcp",
        ...(requirements === undefined ? {} : { requirements }),
      },
      run: { result: "succeeded", finishedAt: NOW, pauseReason: null },
    },
  });
}

// サブタスクを、確認待ちを通さずに、完了か中止にする。
function finishChild(id: string, to: "done" | "canceled") {
  db.run(sql`UPDATE work_items SET status = 'in_review' WHERE id = ${id}`);
  return items.finish(id, "in_review", to, {
    at: LATER,
    actor: "factory",
    reason: to === "done" ? "pr_merged" : "pr_closed",
    runId: null,
  });
}

// サブタスクの完了待ちの親を、利用者が中止にする。
function cancelParent() {
  return items.finish("parent", "awaiting_children", "canceled", {
    at: NOW,
    actor: "human",
    reason: "cancel",
    runId: "run-1",
  });
}

// その中止を、利用者が元に戻す。
function undoCancelOfParent() {
  return items.setStatus("parent", "canceled", "awaiting_children", {
    at: LATER,
    actor: "human",
    reason: "undo_cancel",
    runId: "run-1",
  });
}

describe("the pattern judgement of a split child", () => {
  // 人がサブタスクの文を直すと、ファクトリーの選びが消え、サブタスクは、誰も選んでいない画面のタスクと同じ形になる。
  test("never awaits the judgement, although nobody chose its pattern", () => {
    approve();

    expect(
      items
        .listStartCandidates()
        .filter((item) => item.id.startsWith("child-"))
        .map((item) => item.awaitsPatternJudgement),
    ).toEqual([false, false]);
  });

  test("reads the child as split from a design", () => {
    approve();

    expect(items.findById("child-1")?.splitChild).toBe(true);
  });

  test("does not read the parent as a child", () => {
    approve();

    expect(items.findById("parent")?.splitChild).toBe(false);
  });
});

describe("approveSplit", () => {
  test("writes the approval of the requirements in the same go", () => {
    db.run(
      sql`INSERT INTO run_requirements (run_id, requirements, digest, cost_usd, active_ms, created_at) VALUES ('run-1', '{}', 'digest-r', 0, 0, ${NOW.getTime()})`,
    );

    approve({ runId: "run-1", digest: "digest-r" });

    expect(
      db.values(
        sql`SELECT approved_digest, approved_entry FROM run_requirements WHERE run_id = 'run-1'`,
      ),
    ).toEqual([["digest-r", "mcp"]]);
  });

  test("writes the approval, the children, the split and the parent in one go", () => {
    expect(approve()).toBe(true);

    expect({
      parent: items.findById("parent")?.status,
      children: ["child-1", "child-2"].map((id) => items.findById(id)?.status),
      split: splits.findByParent("parent"),
      listed: splits.listChildren("parent"),
      parentOf: splits.findParentOf("child-2"),
      approved: db.values(
        sql`SELECT approved_digest, approved_entry FROM run_designs WHERE run_id = 'run-1'`,
      ),
      run: createSqliteRunRepository(db).findById("run-1")?.result,
      last: items.lastStatusChange("parent"),
    }).toEqual({
      parent: "awaiting_children",
      children: ["todo", "todo"],
      split: {
        parentId: "parent",
        runId: "run-1",
        approvedDigest: "digest-1",
        createdAt: NOW,
      },
      listed: [
        {
          childId: "child-1",
          parentId: "parent",
          order: 1,
          dependsOn: [],
          criteria: [1],
        },
        {
          childId: "child-2",
          parentId: "parent",
          order: 2,
          dependsOn: [1],
          criteria: [2, 3],
        },
      ],
      parentOf: "parent",
      approved: [["digest-1", "mcp"]],
      run: "succeeded",
      last: {
        from: "paused",
        to: "awaiting_children",
        reason: "design_split",
        runId: "run-1",
        entry: null,
      },
    });
  });

  test("writes nothing the second time", () => {
    approve();

    expect(approve()).toBe(false);
  });

  test("writes nothing when the run does not stop at the gate of the design", () => {
    db.run(sql`UPDATE runs SET pause_reason = 'user' WHERE id = 'run-1'`);

    expect([approve(), splits.listChildren("parent")]).toEqual([false, []]);
  });

  test("writes nothing when the split is there but the design is not approved", () => {
    db.run(
      sql`INSERT INTO work_item_splits (parent_id, run_id, approved_digest, created_at) VALUES ('parent', 'run-1', 'digest-1', ${NOW.getTime()})`,
    );

    expect(approve()).toBe(false);
  });

  test("writes nothing when the parent is not paused", () => {
    db.run(sql`UPDATE work_items SET status = 'running' WHERE id = 'parent'`);

    expect(approve()).toBe(false);
  });
});

describe("the parent of the children", () => {
  test("is done, and its Issue is to be closed, once every child is done", () => {
    approve();
    finishChild("child-1", "done");
    const halfway = items.findById("parent")?.status;
    finishChild("child-2", "done");

    expect({
      halfway,
      parent: items.findById("parent")?.status,
      last: items.lastStatusChange("parent"),
      closures: createSqliteIssueClosureStore(db)
        .listPending()
        .map((closure) => closure.reason),
    }).toEqual({
      halfway: "awaiting_children",
      parent: "done",
      last: {
        from: "awaiting_children",
        to: "done",
        reason: "children_done",
        entry: null,
        runId: null,
      },
      closures: ["children_done"],
    });
  });

  test("keeps waiting when a child was canceled", () => {
    approve();
    finishChild("child-1", "canceled");
    finishChild("child-2", "done");

    expect(items.findById("parent")?.status).toBe("awaiting_children");
  });

  test("keeps waiting when a child has a status that is not known", () => {
    approve();
    finishChild("child-1", "done");
    db.run(sql`UPDATE work_items SET status = 'unknown' WHERE id = 'child-1'`);
    finishChild("child-2", "done");

    expect(items.findById("parent")?.status).toBe("awaiting_children");
  });

  test("is left as it is when it no longer waits", () => {
    approve();
    db.run(sql`UPDATE work_items SET status = 'canceled' WHERE id = 'parent'`);
    finishChild("child-1", "done");
    finishChild("child-2", "done");

    expect(items.findById("parent")?.status).toBe("canceled");
  });

  test("is left waiting, without closing its Issue, while it is in the trash", () => {
    approve();
    db.run(
      sql`UPDATE work_items SET deleted_at = ${NOW.getTime()} WHERE id = 'parent'`,
    );
    finishChild("child-1", "done");
    finishChild("child-2", "done");

    expect({
      parent: db.$client
        .query<{ status: string }, []>(
          "SELECT status FROM work_items WHERE id = 'parent'",
        )
        .get()?.status,
      closures: createSqliteIssueClosureStore(db).listPending().length,
    }).toEqual({ parent: "awaiting_children", closures: 0 });
  });

  test("is done, and its Issue is to be closed, when it is restored after every child is done", () => {
    approve();
    items.markDeleted("parent", NOW);
    finishChild("child-1", "done");
    finishChild("child-2", "done");
    const restoredAt = new Date("2026-12-21T11:00:00.000Z");

    expect(items.restore("parent", restoredAt)).toBe(true);
    expect({
      parent: items.findById("parent")?.status,
      changedAt: db.values(
        sql`SELECT changed_at FROM work_item_status_changes WHERE work_item_id = 'parent' AND to_status = 'done'`,
      ),
      closures: createSqliteIssueClosureStore(db).listPending().length,
    }).toEqual({
      parent: "done",
      changedAt: [[restoredAt.getTime()]],
      closures: 1,
    });
  });

  test("keeps waiting, without closing its Issue, when a child that is done is in the trash", () => {
    approve();
    finishChild("child-1", "done");
    items.markDeleted("child-1", LATER);
    finishChild("child-2", "done");

    expect({
      parent: items.findById("parent")?.status,
      closures: createSqliteIssueClosureStore(db).listPending().length,
    }).toEqual({ parent: "awaiting_children", closures: 0 });
  });

  test("is done when the child in the trash is restored and every child is done", () => {
    approve();
    finishChild("child-1", "done");
    items.markDeleted("child-1", LATER);
    finishChild("child-2", "done");
    const restoredAt = new Date("2026-12-21T11:00:00.000Z");

    expect(items.restore("child-1", restoredAt)).toBe(true);
    expect({
      parent: items.findById("parent")?.status,
      changedAt: db.values(
        sql`SELECT changed_at FROM work_item_status_changes WHERE work_item_id = 'parent' AND to_status = 'done'`,
      ),
      closures: createSqliteIssueClosureStore(db).listPending().length,
    }).toEqual({
      parent: "done",
      changedAt: [[restoredAt.getTime()]],
      closures: 1,
    });
  });

  test("is done, and its Issue is to be closed, when its cancel is undone after every child is done", () => {
    approve();
    cancelParent();
    finishChild("child-1", "done");
    finishChild("child-2", "done");

    expect(undoCancelOfParent()).toBe(true);
    expect({
      parent: items.findById("parent")?.status,
      closures: createSqliteIssueClosureStore(db).listPending().length,
    }).toEqual({ parent: "done", closures: 1 });
  });

  test("waits again when its cancel is undone before every child is done", () => {
    approve();
    cancelParent();
    finishChild("child-1", "done");

    undoCancelOfParent();

    expect(items.findById("parent")?.status).toBe("awaiting_children");
  });

  test("keeps waiting when it is restored before every child is done", () => {
    approve();
    items.markDeleted("parent", NOW);
    finishChild("child-1", "done");

    items.restore("parent", LATER);

    expect(items.findById("parent")?.status).toBe("awaiting_children");
  });
});

describe("the reads", () => {
  test("find nothing for an item that was not split", () => {
    expect([
      splits.findByParent("child-1"),
      splits.findParentOf("parent"),
      splits.listChildren("parent"),
      splits.listChildStates("parent"),
      [...splits.listParentsAmong(["child-1"])],
      [...splits.listParentsAmong([])],
    ]).toEqual([undefined, undefined, [], [], [], []]);
  });

  test("read the parents among the items", () => {
    approve();

    expect([
      ...splits.listParentsAmong(["parent", "child-1", "missing"]),
    ]).toEqual(["parent"]);
  });

  test("read the states of the children, with the ones in the trash", () => {
    approve();
    finishChild("child-1", "done");
    items.markDeleted("child-1", LATER);

    expect(
      splits
        .listChildStates("parent")
        .map(({ childId, order, status, deleted }) => ({
          childId,
          order,
          status,
          deleted,
        })),
    ).toEqual([
      { childId: "child-1", order: 1, status: "done", deleted: true },
      { childId: "child-2", order: 2, status: "todo", deleted: false },
    ]);
  });

  test("read the states of the children of many parents at once", () => {
    approve();
    finishChild("child-1", "done");
    items.markDeleted("child-2", LATER);

    expect([
      ...splits.listChildStatesAmong(["parent", "child-1", "missing"]),
    ]).toEqual([
      [
        "parent",
        [
          { status: "done", deleted: false },
          { status: "todo", deleted: true },
        ],
      ],
    ]);
    expect(splits.listChildStatesAmong([]).size).toBe(0);
  });

  test("read the links of the children in their order, with the ones in the trash", () => {
    approve();
    const [first = 0, second = 0] = ["child-1", "child-2"].map(
      (id) => items.findById(id)?.number ?? 0,
    );
    items.markDeleted("child-1", LATER);
    db.run(sql`UPDATE work_items SET status = 'unknown' WHERE id = 'child-2'`);

    expect(splits.listChildLinks("parent")).toEqual([
      {
        id: "child-1",
        number: first,
        title: "Title child-1",
        status: "todo",
        order: 1,
        dependsOn: [],
        deleted: true,
        costUsd: 0,
      },
      {
        id: "child-2",
        number: second,
        title: "Title child-2",
        status: "todo",
        order: 2,
        dependsOn: [1],
        deleted: false,
        costUsd: 0,
      },
    ]);
    expect(splits.listChildLinks("child-1")).toEqual([]);
  });

  test("add up what the runs of each child cost, with the failed ones and the ones in the trash", () => {
    approve();
    const runs = createSqliteRunRepository(db);
    const spend = (
      workItemId: string,
      attempt: number,
      result: string,
      costUsd: number,
    ) => {
      const id = `${workItemId}-run-${attempt}`;
      runs.add({
        extensionRepository: null,
        extensionSha: null,
        id,
        workItemId,
        attempt,
        repository: "acme/blog",
        branch: `feature/${id}`,
        startedAt: NOW,
      });
      db.run(
        sql`UPDATE runs SET result = ${result}, finished_at = ${LATER.getTime()}, cost_usd = ${costUsd} WHERE id = ${id}`,
      );
    };
    spend("child-1", 1, "failed", 1.5);
    spend("child-1", 2, "succeeded", 2.25);
    spend("child-2", 1, "succeeded", 4);
    items.markDeleted("child-2", LATER);

    expect(
      splits.listChildLinks("parent").map(({ id, costUsd }) => [id, costUsd]),
    ).toEqual([
      ["child-1", 3.75],
      ["child-2", 4],
    ]);
  });

  test("read a child whose status is not known as one that waits, without throwing", () => {
    approve();
    finishChild("child-2", "done");
    db.run(sql`UPDATE work_items SET status = 'unknown' WHERE id = 'child-1'`);

    expect(
      splits.listChildStates("parent").map((child) => child.status),
    ).toEqual(["todo", "done"]);
  });

  test.each(["not json", '["one"]'])(
    "throw for a child whose list is %s",
    (text) => {
      approve();
      db.run(
        sql`UPDATE work_item_split_children SET criteria = ${text} WHERE child_id = 'child-1'`,
      );

      expect(() => splits.listChildren("parent")).toThrow(
        "Work item split child child-1 has an invalid list",
      );
    },
  );
});

describe("recordArrival", () => {
  const FIRST = { baseSha: "a".repeat(40), headSha: "b".repeat(40) };
  const FIXED = { baseSha: "a".repeat(40), headSha: "c".repeat(40) };

  test("shows the first child as arrived to the child that comes after it", () => {
    approve();
    const seen = splits.recordArrival("child-1", FIRST);
    items.markDeleted("child-1", NOW);

    expect([seen, splits.recordArrival("child-2", FIRST)]).toEqual([
      [
        {
          order: 2,
          title: "Title child-2",
          status: "todo",
          deleted: false,
          arrival: null,
        },
      ],
      [
        {
          order: 1,
          title: "Title child-1",
          status: "todo",
          deleted: true,
          arrival: FIRST,
        },
      ],
    ]);
  });

  test("replaces the range when the child arrives again", () => {
    approve();
    splits.recordArrival("child-1", FIRST);
    splits.recordArrival("child-1", FIXED);

    expect(splits.recordArrival("child-2", FIRST)?.[0]?.arrival).toEqual(FIXED);
  });

  test("forgets the arrival of a child that goes back to the queue", () => {
    approve();
    splits.recordArrival("child-1", FIRST);
    db.run(sql`UPDATE work_items SET status = 'failed' WHERE id = 'child-1'`);
    items.setStatus("child-1", "failed", "todo", {
      at: LATER,
      actor: "human",
      reason: "retry",
      runId: null,
    });

    expect(splits.recordArrival("child-2", FIRST)?.[0]?.arrival).toBeNull();
  });

  test("writes nothing for an item that is no child", () => {
    approve();

    expect(splits.recordArrival("parent", FIRST)).toBeUndefined();
  });
});

describe("purgeDeletedBefore", () => {
  test("drops the split of a purged parent and the rows of a purged child", () => {
    approve();
    finishChild("child-2", "done");
    items.markDeleted("parent", NOW);
    items.markDeleted("child-1", NOW);

    items.purgeDeletedBefore(LATER.getTime(), LATER.getTime());

    expect([
      splits.findByParent("parent"),
      splits.findParentOf("child-2"),
      items.findById("child-2")?.status,
    ]).toEqual([undefined, undefined, "done"]);
  });

  test.each<[string, () => void]>([
    ["is not finished", () => {}],
    [
      "went to the trash later and can still be restored",
      () => items.markDeleted("child-2", new Date("2026-12-21T11:00:00.000Z")),
    ],
  ])("keeps the parent while a child %s", (_case, arrange) => {
    approve();
    finishChild("child-1", "done");
    items.markDeleted("parent", NOW);
    arrange();

    const purged = items.purgeDeletedBefore(LATER.getTime(), LATER.getTime());

    expect([purged, splits.findParentOf("child-2")]).toEqual([0, "parent"]);
  });

  test("keeps the parent while a failed child can still be retried", () => {
    approve();
    finishChild("child-1", "done");
    db.run(sql`UPDATE work_items SET status = 'failed' WHERE id = 'child-2'`);
    items.markDeleted("parent", NOW);

    expect(items.purgeDeletedBefore(LATER.getTime(), LATER.getTime())).toBe(0);
  });

  // 今は、サブタスクをさらに分けない(`isSplittable`)。前に分けたタスクが残っていることがある。
  test("keeps a grandparent whose child is finished by the same purge", () => {
    approve();
    finishChild("child-1", "done");
    for (const id of ["grandchild-1", "grandchild-2"])
      items.add(newItem(id, "ui"));
    db.run(
      sql`UPDATE work_items SET status = 'awaiting_children' WHERE id = 'child-2'`,
    );
    db.run(
      sql`UPDATE work_items SET status = 'done' WHERE id = 'grandchild-1'`,
    );
    db.run(
      sql`INSERT INTO work_item_splits (parent_id, run_id, approved_digest, created_at) VALUES ('child-2', 'run-1', 'digest-1', ${NOW.getTime()})`,
    );
    db.run(
      sql`INSERT INTO work_item_split_children (child_id, parent_id, "order", depends_on, criteria) VALUES ('grandchild-1', 'child-2', 1, '[]', '[1]'), ('grandchild-2', 'child-2', 2, '[]', '[2]')`,
    );
    items.markDeleted("parent", NOW);
    items.markDeleted("grandchild-2", NOW);

    const purged = items.purgeDeletedBefore(LATER.getTime(), LATER.getTime());

    expect([
      purged,
      items.findById("child-2")?.status,
      splits.findParentOf("child-2"),
    ]).toEqual([1, "done", "parent"]);
  });

  test("purges the parent once its children are finished", () => {
    approve();
    finishChild("child-1", "done");
    finishChild("child-2", "canceled");
    items.markDeleted("parent", NOW);

    expect(items.purgeDeletedBefore(LATER.getTime(), LATER.getTime())).toBe(1);
  });

  test("finishes the parent when the children left are all done", () => {
    approve();
    finishChild("child-1", "done");
    items.markDeleted("child-2", NOW);
    const nowMs = Date.UTC(2026, 11, 22);

    items.purgeDeletedBefore(LATER.getTime(), nowMs);

    expect({
      children: splits.listChildren("parent").map((child) => child.childId),
      parent: items.findById("parent")?.status,
      changedAt: db.values(
        sql`SELECT changed_at FROM work_item_status_changes WHERE work_item_id = 'parent' AND to_status = 'done'`,
      ),
      closures: createSqliteIssueClosureStore(db).listPending().length,
    }).toEqual({
      children: ["child-1"],
      parent: "done",
      changedAt: [[nowMs]],
      closures: 1,
    });
  });

  // 前のサブタスクを待つかは、着手の回が、兄弟の状態から決める(`predecessorsMerged`)。
  const laterChildWaits = () => {
    const siblings = splits.listChildStates("parent");
    const later = siblings.find((child) => child.childId === "child-2");
    if (later === undefined)
      throw new Error("child-2 is not among the children");
    return !predecessorsMerged(later, siblings);
  };

  test("lets the later child start once the earlier child is purged", () => {
    approve();
    items.markDeleted("child-1", NOW);
    const trashed = laterChildWaits();

    items.purgeDeletedBefore(LATER.getTime(), LATER.getTime());

    expect({ trashed, purged: laterChildWaits() }).toEqual({
      trashed: true,
      purged: false,
    });
  });

  test("keeps the parent waiting when no child is left", () => {
    approve();
    items.markDeleted("child-1", NOW);
    items.markDeleted("child-2", NOW);

    items.purgeDeletedBefore(LATER.getTime(), LATER.getTime());

    expect(items.findById("parent")?.status).toBe("awaiting_children");
  });
});
