import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { eq } from "drizzle-orm";

import type { IssueLeftoverStore } from "@/server/application/ports/issue-leftover-store";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  githubIssueClosures,
  githubIssueLeftovers,
  githubIssues,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteIssueLeftoverStore } from "@/server/infrastructure/db/sqlite-issue-leftover-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import {
  migratedTemplate,
  openTestDatabase,
} from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const MERGED_AT = new Date("2026-12-05T00:00:00.000Z");
const FIRST = new Date("2026-12-05T01:00:00.000Z");
const SECOND = new Date("2026-12-05T02:00:00.000Z");

let db: AppDatabase;
let store: IssueLeftoverStore;

beforeEach(() => {
  db = openTestDatabase();
  store = createSqliteIssueLeftoverStore(db);
});

afterEach(() => {
  db.$client.close();
});

function addRun(workItemId: string, id: string, attempt: number) {
  const runs = createSqliteRunRepository(db);
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId,
    attempt,
    repository: "acme/web",
    repositoryId: "R_1",
    branch: `feature/${id}`,
    startedAt: CREATED_AT,
  });
  runs.update(id, {
    prNumber: attempt,
    prUrl: `https://github.com/acme/web/pull/${attempt}`,
  });
}

function addHistory(
  workItemId: string,
  runId: string | null,
  reason: string,
  at = MERGED_AT,
) {
  db.insert(workItemStatusChanges)
    .values({
      workItemId,
      runId,
      fromStatus: "in_review",
      toStatus: "done",
      changedAt: at,
      reason,
      actor: "factory",
    })
    .run();
}

// Issue から足して、PR のマージで完了したタスク。`changes` で、対象の条件を1つずつ外す。
function addMerged(
  id: string,
  changes: Partial<typeof workItems.$inferInsert> & {
    readonly reason?: string;
    readonly linked?: boolean;
    readonly mergedAt?: Date;
  } = {},
) {
  const { reason = "pr_merged", linked = true, mergedAt, ...columns } = changes;
  createSqliteWorkItemRepository(db).add({
    id,
    source: "github_issue",
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "todo",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  });
  db.update(workItems)
    .set({ status: "done", ...columns })
    .where(eq(workItems.id, id))
    .run();
  addRun(id, `run-${id}`, 1);
  addHistory(id, `run-${id}`, reason, mergedAt);
  if (!linked) return;
  db.insert(githubIssues)
    .values({
      githubNodeId: `I_${id}`,
      repositoryFullName: "acme/issues",
      repositoryGithubId: "R_2",
      number: 3,
      url: "https://github.com/acme/issues/issues/3",
      disposition: "added",
      workItemId: id,
      decidedAt: CREATED_AT,
    })
    .run();
}

const listedIds = () => store.listTargets().map((target) => target.workItemId);

describe("listTargets", () => {
  test("returns an item that a merge completed, even when its Issue is in another repository", () => {
    addMerged("a");

    expect(store.listTargets()).toEqual([
      {
        workItemId: "a",
        workItemNumber: 1,
        title: "Title of a",
        runId: "run-a",
        mergedAt: MERGED_AT,
        pullRequest: {
          repository: "acme/web",
          repositoryId: "R_1",
          number: 1,
          url: "https://github.com/acme/web/pull/1",
        },
        issue: {
          id: "I_a",
          repository: "acme/issues",
          repositoryId: "R_2",
          number: 3,
          url: "https://github.com/acme/issues/issues/3",
        },
        record: undefined,
        closure: undefined,
      },
    ]);
  });

  test.each([
    ["waits for the CI after the merge", { status: "merge_checking" }],
    ["was completed without a change", { reason: "no_change_needed" }],
    ["was split from a design and has no Issue", { linked: false }],
    ["is in the trash", { deletedAt: FIRST }],
    ["is a review", { kind: "review" }],
  ])("leaves out an item that %s", (_case, changes) => {
    addMerged("a", changes);

    expect([listedIds(), store.findTarget("a")]).toEqual([[], undefined]);
  });

  test("keeps the time and the run of the newest merge", () => {
    addMerged("a");
    addRun("a", "run-again", 2);
    addHistory("a", "run-again", "pr_merged", FIRST);
    addHistory("a", null, "post_merge_ci_passed", SECOND);

    expect(
      store.listTargets().map(({ runId, mergedAt }) => [runId, mergedAt]),
    ).toEqual([["run-again", FIRST]]);
  });

  test("puts the newest merge first, and the larger number first at the same time", () => {
    addMerged("a");
    addMerged("b", { mergedAt: FIRST });
    addMerged("c");

    expect(listedIds()).toEqual(["b", "c", "a"]);
  });

  test("returns the plan to close the Issue", () => {
    addMerged("a");
    db.insert(githubIssueClosures)
      .values({ githubNodeId: "I_a", requestedAt: FIRST })
      .run();

    expect(store.findTarget("a")?.closure).toEqual({
      requestedAt: FIRST,
      commentedAt: null,
      closedAt: null,
      gaveUpAt: null,
    });
  });
});

describe("findTarget", () => {
  test("returns only the item with the ID", () => {
    addMerged("a");
    addMerged("b");

    expect(store.findTarget("a")?.workItemId).toBe("a");
  });
});

describe("record", () => {
  const recordOf = () => store.findTarget("a")?.record;

  test("records an open Issue", () => {
    addMerged("a");

    store.record(new Map([["I_a", "open"]]), FIRST);

    expect(recordOf()).toEqual({
      openSeenAt: FIRST,
      unreadableAt: null,
      closedSeenAt: null,
      keptAt: null,
    });
  });

  test("keeps the time it was open when a later read fails", () => {
    addMerged("a");
    store.record(new Map([["I_a", "open"]]), FIRST);

    store.record(new Map([["I_a", "unreadable"]]), SECOND);

    expect(recordOf()).toEqual({
      openSeenAt: FIRST,
      unreadableAt: SECOND,
      closedSeenAt: null,
      keptAt: null,
    });
  });

  test("forgets the failure when the Issue can be read again", () => {
    addMerged("a");
    store.record(new Map([["I_a", "unreadable"]]), FIRST);

    store.record(new Map([["I_a", "open"]]), SECOND);

    expect(recordOf()).toEqual({
      openSeenAt: SECOND,
      unreadableAt: null,
      closedSeenAt: null,
      keptAt: null,
    });
  });

  test("leaves the item out after the Issue was closed, even when it is opened again", () => {
    addMerged("a");
    store.record(new Map([["I_a", "open"]]), FIRST);
    store.record(new Map([["I_a", "closed"]]), FIRST);

    store.record(new Map([["I_a", "open"]]), SECOND);

    expect(listedIds()).toEqual([]);
  });

  // 閉じたタスクは一覧に出ないので、行を直に読む。
  test.each(["open", "unreadable", "closed"] as const)(
    "does not rewrite the record of a closed Issue (%s)",
    (observation) => {
      addMerged("a");
      store.record(new Map([["I_a", "open"]]), FIRST);
      store.record(new Map([["I_a", "closed"]]), FIRST);

      store.record(new Map([["I_a", observation]]), SECOND);

      expect(db.select().from(githubIssueLeftovers).all()).toEqual([
        {
          githubNodeId: "I_a",
          openSeenAt: FIRST,
          unreadableAt: null,
          closedSeenAt: FIRST,
          keptAt: null,
          keptEntry: null,
        },
      ]);
    },
  );
});

describe("keep", () => {
  test("leaves out only the item whose Issue a person keeps open", () => {
    addMerged("a");
    addMerged("b");
    store.record(
      new Map([
        ["I_a", "open"],
        ["I_b", "open"],
      ]),
      FIRST,
    );

    store.keep("I_a", SECOND, "screen");

    expect([listedIds(), store.findTarget("a")]).toEqual([["b"], undefined]);
  });

  test("lasts after a later read and after the database is opened again", () => {
    const dir = mkdtempSync(join(tmpdir(), "afktory-leftover-"));
    const path = join(dir, "factory.db");
    try {
      db.$client.close();
      writeFileSync(path, migratedTemplate());
      db = openDatabase(path, { backup: false });
      store = createSqliteIssueLeftoverStore(db);
      addMerged("a");
      store.record(new Map([["I_a", "open"]]), FIRST);
      store.keep("I_a", FIRST, "screen");
      store.record(new Map([["I_a", "open"]]), SECOND);
      db.$client.close();

      db = openDatabase(path, { backup: false });
      store = createSqliteIssueLeftoverStore(db);

      expect(listedIds()).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("decisionOf", () => {
  // 閉じる予定の行を足す。`changes` で、理由と、あきらめたかと、入口を変える。
  function addClosure(
    changes: Partial<typeof githubIssueClosures.$inferInsert> = {},
  ) {
    db.insert(githubIssueClosures)
      .values({
        githubNodeId: "I_a",
        requestedAt: FIRST,
        reason: "left_open_after_merge",
        entry: "mcp",
        ...changes,
      })
      .run();
  }

  function readOpen() {
    addMerged("a");
    store.record(new Map([["I_a", "open"]]), FIRST);
  }

  test("answers nothing for an Issue that nobody decided about", () => {
    readOpen();

    expect(store.decisionOf("a")).toBeUndefined();
  });

  test("answers who chose to keep the Issue open", () => {
    readOpen();

    store.keep("I_a", SECOND, "mcp");

    expect(store.decisionOf("a")).toEqual({ action: "keep", entry: "mcp" });
  });

  test("answers who chose to close the Issue", () => {
    readOpen();

    addClosure();

    expect(store.decisionOf("a")).toEqual({ action: "close", entry: "mcp" });
  });

  test("answers an unknown entry as none", () => {
    readOpen();

    addClosure({ entry: "carrier_pigeon" });

    expect(store.decisionOf("a")).toEqual({ action: "close", entry: null });
  });

  test.each([
    ["gave up", { gaveUpAt: SECOND }],
    ["was made by the completion", { reason: "no_change_needed" }],
  ])("does not count a plan to close that %s", (_case, changes) => {
    readOpen();

    addClosure(changes);

    expect(store.decisionOf("a")).toBeUndefined();
  });

  test("still answers who closed the Issue when only its comment was given up", () => {
    readOpen();

    addClosure({ closedAt: FIRST, gaveUpAt: SECOND });

    expect(store.decisionOf("a")).toEqual({ action: "close", entry: "mcp" });
  });

  test("counts the choice to keep over a plan that gave up", () => {
    readOpen();
    addClosure({ gaveUpAt: SECOND });

    store.keep("I_a", SECOND, "screen");

    expect(store.decisionOf("a")).toEqual({ action: "keep", entry: "screen" });
  });
});
