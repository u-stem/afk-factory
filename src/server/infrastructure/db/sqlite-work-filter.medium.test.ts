import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { DECISION_PAUSE_REASONS } from "@/server/domain/run";
import type { FilterCondition } from "@/server/domain/work-filter";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteOpenMatchSource } from "@/server/infrastructure/db/sqlite-open-match-source";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

// 日本時間の 2026年12月20日の朝9時。
const NOW = new Date("2026-12-20T00:00:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  for (const id of ["shop", "blog"]) {
    products.add({ id, name: id, createdAt: NOW, updatedAt: NOW });
  }
});

afterEach(() => {
  db.$client.close();
});

function add(id: string, changes: Partial<NewWorkItem> = {}) {
  createSqliteWorkItemRepository(db).add({
    id,
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: "shop",
    repository: null,
    source: "ui",
    status: "todo",
    createdAt: NOW,
    updatedAt: NOW,
    ...changes,
  });
}

let attempts = 0;

// 実行を足す。足すたびに、新しい実行になる。
function addRun(
  workItemId: string,
  values: {
    readonly repository?: string;
    readonly result?: "failed";
    readonly costUsd?: number;
    readonly prNumber?: number;
    readonly flags?: readonly string[];
  } = {},
): string {
  attempts += 1;
  const id = `run-${attempts}`;
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId,
    attempt: attempts,
    repository: values.repository ?? "acme/shop",
    branch: `feature/${id}`,
    startedAt: new Date(NOW.getTime() + attempts),
  });
  db.run(
    sql`UPDATE runs SET result = ${values.result ?? "succeeded"}, cost_usd = ${values.costUsd ?? 0}, pr_number = ${values.prNumber ?? null}, change_summary = ${values.flags === undefined ? null : JSON.stringify({ flags: values.flags.map((kind) => ({ kind, count: 1 })) })} WHERE id = ${id}`,
  );
  return id;
}

function addRepository(productId: string, fullName: string) {
  db.run(
    sql`INSERT INTO repositories (id, product_id, full_name, created_at) VALUES (${fullName}, ${productId}, ${fullName}, ${NOW.getTime()})`,
  );
}

// 条件に当たるタスク。並びの順は決まっていないので、名前の順にする。
function matches(...filter: readonly FilterCondition[]): readonly string[] {
  return [
    ...createSqliteOpenMatchSource(db).listOpenMatchIds({
      filter,
      now: NOW,
    }),
  ].toSorted();
}

describe("listOpenMatchIds", () => {
  test("keeps every unfinished item without a condition", () => {
    add("open");
    add("ended");
    add("gone");
    db.run(sql`UPDATE work_items SET status = 'done' WHERE id = 'ended'`);
    db.run(sql`UPDATE work_items SET deleted_at = 1 WHERE id = 'gone'`);

    expect(matches()).toEqual(["open"]);
  });

  test("keeps a finished item while its source issue is still open", () => {
    for (const id of ["left", "closed", "kept"]) {
      add(id);
      db.run(
        sql`INSERT INTO github_issues (github_node_id, repository_full_name, repository_github_id, number, url, disposition, work_item_id, decided_at) VALUES (${id}, 'acme/shop', 'R', 1, 'https://github.com/acme/shop/issues/1', 'added', ${id}, ${NOW.getTime()})`,
      );
      db.run(
        sql`INSERT INTO github_issue_leftovers (github_node_id, open_seen_at) VALUES (${id}, 1)`,
      );
    }
    db.run(sql`UPDATE work_items SET status = 'done'`);
    db.run(
      sql`UPDATE github_issue_leftovers SET closed_seen_at = 2 WHERE github_node_id = 'closed'`,
    );
    db.run(
      sql`UPDATE github_issue_leftovers SET kept_at = 2 WHERE github_node_id = 'kept'`,
    );

    expect(matches()).toEqual(["left"]);
  });

  test("keeps only what meets every condition", () => {
    add("both", { kind: "bug", source: "cli" });
    add("one", { kind: "bug" });

    expect(
      matches(
        { field: "kind", values: ["bug"] },
        { field: "source", values: ["cli"] },
      ),
    ).toEqual(["both"]);
  });
});

describe("the conditions that choose from values", () => {
  test("keeps the kinds that were chosen", () => {
    add("bug", { kind: "bug" });
    add("chore", { kind: "chore" });
    add("feature");

    expect(matches({ field: "kind", values: ["bug", "chore"] })).toEqual([
      "bug",
      "chore",
    ]);
  });

  test("keeps the kinds that were not chosen", () => {
    add("bug", { kind: "bug" });
    add("feature");

    expect(matches({ field: "kind", values: ["bug"], not: true })).toEqual([
      "feature",
    ]);
  });

  test("keeps the status", () => {
    add("todo");
    add("held", { status: "on_hold" });

    expect(matches({ field: "status", values: ["on_hold"] })).toEqual(["held"]);
  });

  describe("a pause that waits for the person's decision", () => {
    function addPaused(id: string, reason: string) {
      add(id);
      addRun(id);
      db.run(
        sql`UPDATE runs SET result = 'paused', pause_reason = ${reason} WHERE work_item_id = ${id}`,
      );
      db.run(sql`UPDATE work_items SET status = 'paused' WHERE id = ${id}`);
    }

    beforeEach(() => {
      addPaused("stopped", "user");
      for (const reason of DECISION_PAUSE_REASONS) addPaused(reason, reason);
      add("pull-request");
      db.run(
        sql`UPDATE work_items SET status = 'in_review' WHERE id = 'pull-request'`,
      );
    });

    test("is found as waiting to be confirmed", () => {
      expect(
        matches({ field: "status", values: ["in_review", "reported"] }),
      ).toEqual([...DECISION_PAUSE_REASONS, "pull-request"].toSorted());
    });

    test("is not found as paused", () => {
      expect(matches({ field: "status", values: ["paused"] })).toEqual([
        "stopped",
      ]);
    });

    test("is judged by the newest run", () => {
      addRun("design_review");
      db.run(
        sql`UPDATE runs SET result = 'paused', pause_reason = 'user' WHERE id = ${`run-${attempts}`}`,
      );

      expect(matches({ field: "status", values: ["paused"] })).toEqual([
        "design_review",
        "stopped",
      ]);
    });
  });

  test("takes a deleted product as undecided", () => {
    add("in-shop");
    add("in-blog", { productId: "blog" });
    add("undecided", { productId: null });
    db.run(sql`UPDATE products SET deleted_at = 1 WHERE id = 'blog'`);

    expect(matches({ field: "product", values: [null] })).toEqual([
      "in-blog",
      "undecided",
    ]);
  });

  test("keeps the undecided product when another one is left out", () => {
    add("in-shop");
    add("undecided", { productId: null });

    expect(matches({ field: "product", values: ["shop"], not: true })).toEqual([
      "undecided",
    ]);
  });

  test("finds the documents that the pattern writes", () => {
    add("design", { pattern: "design_first" });
    add("both", { pattern: "requirements_design_first" });
    add("plain", { pattern: "implementation" });
    add("unchosen");

    expect([
      matches({ field: "documents", values: ["design"] }),
      matches({ field: "documents", values: ["none"] }),
    ]).toEqual([
      ["both", "design"],
      ["plain", "unchosen"],
    ]);
  });
});

describe("the changes that need caution", () => {
  test("are the ones of the newest run of the current pull request", () => {
    add("raised");
    addRun("raised", { prNumber: 1, flags: [] });
    addRun("raised", { prNumber: 1, flags: ["migrations"] });
    addRun("raised", { prNumber: 1 });

    expect([
      matches({ field: "caution", values: ["present"] }),
      matches({ field: "caution", values: ["absent"] }),
    ]).toEqual([["raised"], []]);
  });

  test("are absent when the stored kinds are no longer counted", () => {
    add("renamed");
    addRun("renamed", { prNumber: 1, flags: ["test_changed"] });

    expect(matches({ field: "caution", values: ["absent"] })).toEqual([
      "renamed",
    ]);
  });

  test("are none when only a former pull request had a record", () => {
    add("redone");
    addRun("redone", { prNumber: 1, flags: ["migrations"] });
    addRun("redone");
    add("new");

    expect(matches({ field: "caution", values: ["none"] })).toEqual([
      "new",
      "redone",
    ]);
  });
});

describe("the repository", () => {
  test("is the one of the newest run", () => {
    add("moved", { repository: "acme/old" });
    addRun("moved", { repository: "acme/old" });
    addRun("moved", { repository: "acme/new" });

    expect([
      matches({ field: "repository", values: ["acme/new"] }),
      matches({ field: "repository", values: ["acme/old"] }),
    ]).toEqual([["moved"], []]);
  });

  test("is the chosen one before the first run", () => {
    add("chosen", { repository: "acme/chosen" });

    expect(matches({ field: "repository", values: ["acme/chosen"] })).toEqual([
      "chosen",
    ]);
  });

  test("is the only one of the product when none is chosen", () => {
    add("in-shop");
    add("in-blog", { productId: "blog" });
    addRepository("shop", "acme/shop");
    addRepository("blog", "acme/blog");
    addRepository("blog", "acme/theme");

    expect([
      matches({ field: "repository", values: ["acme/shop"] }),
      matches({
        field: "repository",
        values: ["acme/blog", "acme/theme"],
      }),
    ]).toEqual([["in-shop"], []]);
  });
});

describe("the other conditions", () => {
  test("finds every word of the title, and the number", () => {
    add("login", { title: "Fix the Login page" });
    add("page", { title: "Add a page" });

    expect([
      matches({ field: "title", text: "page login" }),
      matches({ field: "title", text: "AFK-2" }),
    ]).toEqual([["login"], ["page"]]);
  });

  test("counts the days of the registration in Japan", () => {
    add("today", { createdAt: new Date("2026-12-20T00:00:00.000+09:00") });
    add("yesterday", { createdAt: new Date("2026-12-19T23:59:59.999+09:00") });

    expect([
      matches({ field: "created", within: 1 }),
      matches({ field: "created", until: "2026-12-19" }),
      matches({ field: "created", since: "2026-12-20" }),
      matches({
        field: "created",
        since: "2026-12-19",
        until: "2026-12-20",
      }),
    ]).toEqual([["today"], ["yesterday"], ["today"], ["today", "yesterday"]]);
  });

  test("never finds an unfinished item by the day of its end", () => {
    add("open");

    expect(matches({ field: "finished", within: 30 })).toEqual([]);
  });

  test("adds up the cost of the runs, with both ends taken in", () => {
    add("cheap");
    add("costly");
    addRun("costly", { costUsd: 1.5 });
    addRun("costly", { costUsd: 0.5 });

    expect([
      matches({ field: "cost", min: 2 }),
      matches({ field: "cost", max: 0 }),
      matches({ field: "cost", min: 2, max: 2 }),
    ]).toEqual([["costly"], ["cheap"], ["costly"]]);
  });
});

describe("the conditions of yes and no", () => {
  // 当たるタスク `yes` を作る。当たらないタスク `no` は、どの条件でも同じである。
  const PREPARE = {
    routine: () => add("yes", { source: "audit", kind: "investigation" }),
    issue: () => {
      add("yes");
      // 断った Issue は、タスクと結ばれない。
      for (const [id, workItemId] of [
        ["added", "yes"],
        ["declined", null],
      ]) {
        db.run(
          sql`INSERT INTO github_issues (github_node_id, repository_full_name, repository_github_id, number, url, disposition, work_item_id, decided_at) VALUES (${id}, 'acme/shop', 'R', 1, 'https://github.com/acme/shop/issues/1', ${id}, ${workItemId}, ${NOW.getTime()})`,
        );
      }
    },
    split: () => {
      add("yes", { status: "awaiting_children" });
      const runId = addRun("yes");
      db.run(
        sql`INSERT INTO work_item_splits (parent_id, run_id, approved_digest, created_at) VALUES ('yes', ${runId}, 'digest', ${NOW.getTime()})`,
      );
      db.run(
        sql`INSERT INTO work_item_split_children (child_id, parent_id, "order", depends_on, criteria) VALUES ('no', 'yes', 1, '[]', '[1]')`,
      );
    },
    caused_bug: () => {
      add("yes");
      db.run(
        sql`UPDATE work_items SET caused_by_work_item_id = 'yes', kind = 'bug' WHERE id = 'no'`,
      );
    },
    failed: () => {
      add("yes");
      addRun("yes", { result: "failed" });
      addRun("yes");
      addRun("no");
    },
    image: () => {
      add("yes");
      db.run(
        sql`INSERT INTO work_item_images (id, work_item_id, position, media_type, byte_size, created_at, data) VALUES ('i', 'yes', 0, 'image/png', 1, ${NOW.getTime()}, x'00')`,
      );
    },
    recording: () => {
      add("yes");
      for (const [runId, outcome] of [
        [addRun("yes"), "recorded"],
        [addRun("no"), "failed"],
      ]) {
        db.run(
          sql`INSERT INTO run_recordings (run_id, head_sha, state, outcome, created_at) VALUES (${runId}, 'sha', 'finished', ${outcome}, ${NOW.getTime()})`,
        );
      }
    },
  } as const;

  test.each([
    "routine",
    "issue",
    "split",
    "caused_bug",
    "failed",
    "image",
    "recording",
  ] as const)("tells the items apart by %s", (field) => {
    add("no");
    PREPARE[field]();

    expect([
      matches({ field, is: true }),
      matches({ field, is: false }),
    ]).toEqual([["yes"], ["no"]]);
  });

  test("takes a review as routine", () => {
    add("review", { kind: "review" });

    expect(matches({ field: "routine", is: true })).toEqual(["review"]);
  });

  test("forgets the bug that is in the trash", () => {
    add("cause");
    add("bug", { kind: "bug", causedBy: "cause" });
    db.run(sql`UPDATE work_items SET deleted_at = 1 WHERE id = 'bug'`);

    expect(matches({ field: "caused_bug", is: true })).toEqual([]);
  });
});
