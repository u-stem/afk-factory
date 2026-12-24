import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { CiRepairRead } from "@/server/application/ports/ci-repair-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { ciRepairs, workItems } from "@/server/infrastructure/db/schema";
import { createSqliteCiRepairStore } from "@/server/infrastructure/db/sqlite-ci-repair-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const FIRST = new Date("2026-12-02T00:00:00.000Z");
const LATER = new Date("2026-12-03T00:00:00.000Z");
const HEAD = "a".repeat(40);
const NEXT = "b".repeat(40);

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  for (const id of ["item-a", "item-b"]) {
    items.add({
      id,
      source: "ui",
      title: `Title of ${id}`,
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
      status: "todo",
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: `run-of-${id}`,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: `feature/afk-${id}`,
      startedAt: CREATED_AT,
    });
  }
});

afterEach(() => {
  db.$client.close();
});

function setup() {
  const store = createSqliteCiRepairStore(db);
  const fail = (id: string, headSha: string, at = FIRST, item = "item-a") => {
    store.recordFailed({
      id,
      workItemId: item,
      originRunId: `run-of-${item}`,
      headSha,
      at,
    });
  };
  return { store, fail };
}

const KEY = { originRunId: "run-of-item-a", headSha: HEAD };

// 正しい行の、確かめる欄だけを並べる。
function rowsOf(reads: readonly CiRepairRead[]) {
  return reads.map((read) =>
    read.kind === "invalid"
      ? read.error.message
      : [read.repair.id, read.repair.state, read.repair.reason],
  );
}

describe("recordFailed", () => {
  test("adds one row for a head", () => {
    const { store, fail } = setup();

    fail("one", HEAD);
    fail("two", HEAD, LATER);

    expect(store.listByOrigin("run-of-item-a")).toEqual([
      {
        kind: "repair",
        repair: {
          id: "one",
          workItemId: "item-a",
          originRunId: "run-of-item-a",
          headSha: HEAD,
          state: "detected",
          cause: null,
          reason: null,
          detectedAt: FIRST,
          diagnosedAt: null,
          finishedAt: null,
        },
      },
    ]);
  });

  test("keeps the row that was given up while the same failure goes on", () => {
    const { store, fail } = setup();
    fail("one", HEAD);
    store.giveUp("one", {
      cause: "undecided",
      reason: "cause_undecided",
      at: LATER,
    });

    fail("two", HEAD, LATER);

    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["one", "gave_up", "cause_undecided"],
    ]);
  });

  test("starts over when the same head fails again after it passed", () => {
    const { store, fail } = setup();
    fail("one", HEAD);
    store.giveUp("one", {
      cause: "undecided",
      reason: "cause_undecided",
      at: FIRST,
    });
    store.recordRecovered({ ...KEY, at: FIRST });

    fail("two", HEAD, LATER);

    expect(store.listByOrigin("run-of-item-a")).toEqual([
      {
        kind: "repair",
        repair: {
          id: "one",
          workItemId: "item-a",
          originRunId: "run-of-item-a",
          headSha: HEAD,
          state: "detected",
          cause: null,
          reason: null,
          detectedAt: LATER,
          diagnosedAt: null,
          finishedAt: null,
        },
      },
    ]);
  });
});

describe("the end of a failure", () => {
  test("is written when the CI of the head passes", () => {
    const { store, fail } = setup();
    fail("one", HEAD);
    fail("other", HEAD, FIRST, "item-b");

    store.recordRecovered({ ...KEY, at: LATER });

    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["one", "recovered", null],
    ]);
    expect(rowsOf(store.listByOrigin("run-of-item-b"))).toEqual([
      ["other", "detected", null],
    ]);
  });

  test("is written for the other heads when the head changes", () => {
    const { store, fail } = setup();
    fail("one", HEAD);
    fail("two", NEXT, LATER);

    store.supersedeOthers({ ...KEY, headSha: NEXT, at: LATER });

    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["two", "detected", null],
      ["one", "superseded", null],
    ]);
  });

  test("leaves a failure that is being fixed", () => {
    const { store, fail } = setup();
    fail("one", HEAD);
    db.update(ciRepairs).set({ state: "fixing" }).run();

    store.supersedeOthers({ ...KEY, headSha: NEXT, at: LATER });

    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["one", "fixing", null],
    ]);
  });
});

describe("hold and giveUp", () => {
  test("write and clear the reason of a detected failure", () => {
    const { store, fail } = setup();
    fail("one", HEAD);

    store.hold("one", "auto_run_off");
    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["one", "detected", "auto_run_off"],
    ]);

    store.hold("one", null);
    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["one", "detected", null],
    ]);
  });

  test("write the cause once", () => {
    const { store, fail } = setup();
    fail("one", HEAD);
    const outcome = {
      cause: "pull_request",
      reason: "repair_unsupported",
      at: LATER,
    } as const;

    expect(store.giveUp("one", outcome)).toBe(true);
    expect(store.giveUp("one", outcome)).toBe(false);
    store.hold("one", "auto_run_off");

    expect(store.listByOrigin("run-of-item-a")).toEqual([
      {
        kind: "repair",
        repair: {
          id: "one",
          workItemId: "item-a",
          originRunId: "run-of-item-a",
          headSha: HEAD,
          state: "gave_up",
          cause: "pull_request",
          reason: "repair_unsupported",
          detectedAt: FIRST,
          diagnosedAt: LATER,
          finishedAt: LATER,
        },
      },
    ]);
  });
});

test.each(["state", "cause", "reason"])(
  "returns a row with a wrong %s as invalid, next to the others",
  (field) => {
    const { store, fail } = setup();
    fail("one", HEAD);
    db.update(ciRepairs)
      .set({ [field]: "other" })
      .run();
    fail("two", NEXT, LATER);

    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["two", "detected", null],
      `Invalid CI repair row one: ${field} invalid_value`,
    ]);
  },
);

test("is purged with the work item", () => {
  const { store, fail } = setup();
  fail("one", HEAD);
  fail("other", HEAD, FIRST, "item-b");
  db.update(workItems)
    .set({ deletedAt: FIRST })
    .where(eq(workItems.id, "item-a"))
    .run();

  createSqliteWorkItemRepository(db).purgeDeletedBefore(
    LATER.getTime(),
    LATER.getTime(),
  );

  expect(store.listByOrigin("run-of-item-a")).toEqual([]);
  expect(store.listByOrigin("run-of-item-b")).toHaveLength(1);
});
