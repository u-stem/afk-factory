import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { NewChangeRequest } from "@/server/application/ports/change-request-repository";
import type { CiRepairRead } from "@/server/application/ports/ci-repair-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  ciRepairs,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteCiRepairStore } from "@/server/infrastructure/db/sqlite-ci-repair-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const FIRST = new Date("2026-12-02T00:00:00.000Z");
const LATER = new Date("2026-12-03T00:00:00.000Z");
const AFTER = new Date("2026-12-04T00:00:00.000Z");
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
  const fail = (
    id: string,
    headSha: string,
    at = FIRST,
    item = "item-a",
    failedAt?: Date,
  ) => {
    store.recordFailed({
      id,
      workItemId: item,
      originRunId: `run-of-${item}`,
      headSha,
      at,
      failedAt,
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
          rerun: null,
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

  test("divides a failure given up again when a check failed after that", () => {
    const { store, fail } = setup();
    fail("one", HEAD);
    fail("other", NEXT);
    fail("another", HEAD, FIRST, "item-b");
    for (const id of ["one", "other", "another"]) {
      store.giveUp(id, {
        cause: "undecided",
        reason: "cause_undecided",
        at: LATER,
      });
    }

    fail("two", HEAD, AFTER, "item-a", LATER);
    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toContainEqual([
      "one",
      "gave_up",
      "cause_undecided",
    ]);
    fail("two", HEAD, AFTER, "item-a", AFTER);

    expect(store.listByOrigin("run-of-item-a")).toContainEqual({
      kind: "repair",
      repair: {
        id: "one",
        workItemId: "item-a",
        originRunId: "run-of-item-a",
        headSha: HEAD,
        state: "detected",
        cause: null,
        reason: null,
        rerun: null,
        // 通知の鍵に使うので、変えない。
        detectedAt: FIRST,
        diagnosedAt: null,
        finishedAt: null,
      },
    });
    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toContainEqual([
      "other",
      "gave_up",
      "cause_undecided",
    ]);
    expect(rowsOf(store.listByOrigin("run-of-item-b"))).toEqual([
      ["another", "gave_up", "cause_undecided"],
    ]);
  });

  test("leaves a rerun of the factory when a check failed after it", () => {
    const { store, fail } = setup();
    fail("one", HEAD);
    store.startRerun("one", { cause: "unrelated", jobIds: [11], at: FIRST });

    fail("two", HEAD, AFTER, "item-a", AFTER);

    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["one", "rerun", null],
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
          rerun: null,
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
          rerun: null,
          detectedAt: FIRST,
          diagnosedAt: LATER,
          finishedAt: LATER,
        },
      },
    ]);
  });
});

describe("a rerun", () => {
  const RERUN = { cause: "unrelated", jobIds: [11, 12], at: LATER } as const;
  const repairOf = (reads: readonly CiRepairRead[]) =>
    reads.flatMap((read) => (read.kind === "repair" ? [read.repair] : []))[0];

  test("is written once, with the jobs and the time", () => {
    const { store, fail } = setup();
    fail("one", HEAD);
    store.hold("one", "auto_run_off");

    expect(store.startRerun("one", RERUN)).toBe(true);
    expect(store.startRerun("one", RERUN)).toBe(false);

    expect(repairOf(store.listByOrigin("run-of-item-a"))).toEqual(
      expect.objectContaining({
        state: "rerun",
        cause: "unrelated",
        reason: null,
        rerun: { jobIds: [11, 12], at: LATER, problem: null },
        diagnosedAt: LATER,
        finishedAt: null,
      }),
    );
  });

  test("is given up with the reason, only while it is a rerun", () => {
    const { store, fail } = setup();
    fail("one", HEAD);
    const outcome = { reason: "rerun_failed", at: LATER } as const;
    store.giveUpRerun("one", outcome);
    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["one", "detected", null],
    ]);
    store.startRerun("one", RERUN);

    store.giveUpRerun("one", outcome);

    expect(repairOf(store.listByOrigin("run-of-item-a"))).toEqual(
      expect.objectContaining({
        state: "gave_up",
        cause: "unrelated",
        reason: "rerun_failed",
        finishedAt: LATER,
      }),
    );
  });

  test.each([
    ["rerun_refused", "rerun_refused"],
    ["rerun_missing", "rerun_missing"],
    ["rerun_failed", null],
  ] as const)(
    "given up by %s leaves the problem %s after a check failed again",
    (reason, problem) => {
      const { store, fail } = setup();
      fail("one", HEAD);
      store.startRerun("one", RERUN);
      store.giveUpRerun("one", { reason, at: LATER });

      fail("two", HEAD, AFTER, "item-a", AFTER);

      expect(repairOf(store.listByOrigin("run-of-item-a"))).toEqual(
        expect.objectContaining({
          state: "detected",
          reason: null,
          rerun: { jobIds: [11, 12], at: LATER, problem },
        }),
      );
    },
  );

  test("goes back to be divided again and stays recorded, only while it is a rerun", () => {
    const { store, fail } = setup();
    fail("one", HEAD);
    const before = repairOf(store.listByOrigin("run-of-item-a"));
    store.startRerun("one", RERUN);

    store.reopenRerun("one");

    expect(repairOf(store.listByOrigin("run-of-item-a"))).toEqual(
      expect.objectContaining({
        state: "detected",
        cause: null,
        reason: null,
        rerun: { jobIds: [11, 12], at: LATER, problem: null },
        detectedAt: before?.detectedAt,
        diagnosedAt: null,
        finishedAt: null,
      }),
    );
    expect(store.startRerun("one", RERUN)).toBe(false);

    store.giveUp("one", {
      cause: "unrelated",
      reason: "rerun_failed",
      at: LATER,
    });
    store.reopenRerun("one");
    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["one", "gave_up", "rerun_failed"],
    ]);
  });

  test("stays recorded when the same head fails again after it passed", () => {
    const { store, fail } = setup();
    fail("one", HEAD);
    store.startRerun("one", RERUN);
    store.recordRecovered({ ...KEY, at: LATER });
    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["one", "recovered", null],
    ]);

    fail("two", HEAD, LATER);

    expect(repairOf(store.listByOrigin("run-of-item-a"))).toEqual(
      expect.objectContaining({
        state: "detected",
        cause: null,
        rerun: { jobIds: [11, 12], at: LATER, problem: null },
      }),
    );
    expect(store.startRerun("one", RERUN)).toBe(false);
  });

  test.each<[string, Partial<typeof ciRepairs.$inferInsert>]>([
    ["no jobs", { rerunAt: LATER }],
    ["no time", { rerunJobIds: "[11]" }],
    ["jobs that are not JSON", { rerunJobIds: "[", rerunAt: LATER }],
    ["jobs in a wrong shape", { rerunJobIds: "[]", rerunAt: LATER }],
    ["the state without a record", { state: "rerun" }],
    ["a problem without a record", { rerunProblem: "rerun_refused" }],
    [
      "an unknown problem",
      { rerunJobIds: "[11]", rerunAt: LATER, rerunProblem: "rerun_failed" },
    ],
  ])("is invalid with %s", (_name, change) => {
    const { store, fail } = setup();
    fail("one", HEAD);
    db.update(ciRepairs).set(change).run();

    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      "Invalid CI repair row one: rerun invalid_value",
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

describe("a fix", () => {
  type Entries = NewChangeRequest["entries"];
  const CI = {
    id: "entry-ci",
    kind: "auto_ci",
    github: null,
    body: "Fix the CI.",
  } as const;
  const TYPED = {
    id: "entry-typed",
    kind: "screen",
    github: null,
    body: "Fix the title.",
  } as const;
  const requestOf = (entries: Entries = [CI]): NewChangeRequest => ({
    id: "request-1",
    workItemId: "item-a",
    originRunId: "run-of-item-a",
    requestedAt: LATER,
    entries,
  });
  const fixOf = (request = requestOf()) =>
    ({ cause: "pull_request", at: LATER, request }) as const;

  // 見つけた失敗に、修正の依頼を並べたところ。
  function startedFix() {
    const { store, fail } = setup();
    const requests = createSqliteChangeRequestRepository(db);
    fail("one", HEAD);
    expect(store.startFix("one", fixOf())).toBe(true);
    // 依頼から始めた実行を足す。
    const startRun = () => {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: "run-fix",
        workItemId: "item-a",
        attempt: 2,
        repository: "acme/web",
        branch: "feature/afk-item-a",
        startedAt: LATER,
      });
      db.update(changeRequests).set({ runId: "run-fix" }).run();
    };
    return { store, fail, requests, startRun };
  }

  test("queues the request and writes the cause together", () => {
    const { store, requests } = startedFix();

    expect(requests.findQueued("item-a")?.entries).toEqual([
      expect.objectContaining({ id: "entry-ci", kind: "auto_ci" }),
    ]);
    expect(store.listByOrigin("run-of-item-a")).toEqual([
      {
        kind: "repair",
        repair: expect.objectContaining({
          state: "fixing",
          cause: "pull_request",
          reason: null,
          diagnosedAt: LATER,
          finishedAt: null,
        }),
      },
    ]);
  });

  test("is not queued next to a request that waits", () => {
    const { store, fail } = setup();
    const requests = createSqliteChangeRequestRepository(db);
    fail("one", HEAD);
    requests.add({ ...requestOf([TYPED]), id: "request-0" });

    expect(store.startFix("one", fixOf())).toBe(false);

    expect(requests.findQueued("item-a")?.id).toBe("request-0");
    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["one", "detected", null],
    ]);
  });

  test("is not queued for a failure that is no longer waiting", () => {
    const { store, fail } = setup();
    fail("one", HEAD);
    store.recordRecovered({ ...KEY, at: LATER });

    expect(store.startFix("one", fixOf())).toBe(false);

    expect(
      createSqliteChangeRequestRepository(db).findQueued("item-a"),
    ).toBeUndefined();
  });

  test("is listed until it ends, with what its run did", () => {
    const { store, startRun } = startedFix();
    const listed = {
      id: "one",
      originRunId: "run-of-item-a",
      headSha: HEAD,
      alone: true,
    };
    expect(store.listFixes()).toEqual([
      { ...listed, progress: { withdrawn: false, run: null, declined: false } },
    ]);

    startRun();
    expect(store.listFixes()).toEqual([
      {
        ...listed,
        progress: {
          withdrawn: false,
          run: { ended: false, pushed: false },
          declined: false,
        },
      },
    ]);

    db.update(runs)
      .set({ result: "succeeded", pushedSha: NEXT })
      .where(eq(runs.id, "run-fix"))
      .run();
    db.update(changeRequestEntries)
      .set({ replyKind: "decline", replyBody: "No.", repliedAt: AFTER })
      .run();
    expect(store.listFixes()).toEqual([
      {
        ...listed,
        progress: {
          withdrawn: false,
          run: { ended: true, pushed: true },
          declined: true,
        },
      },
    ]);
  });

  test.each<[string, Entries]>([
    ["last", [TYPED, CI]],
    ["first", [CI, TYPED]],
  ])("takes only the answer to the CI when it is %s", (_name, entries) => {
    const { store, fail } = setup();
    fail("one", HEAD);
    store.startFix("one", fixOf(requestOf(entries)));
    const answer = (id: string, replyKind: string) =>
      db
        .update(changeRequestEntries)
        .set({ replyKind, replyBody: "Text.", repliedAt: AFTER })
        .where(eq(changeRequestEntries.id, id))
        .run();
    const listed = () =>
      store
        .listFixes()
        .map(({ alone, progress }) => [alone, progress.declined]);

    answer("entry-typed", "decline");
    answer("entry-ci", "fix");
    expect(listed()).toEqual([[false, false]]);

    answer("entry-typed", "fix");
    answer("entry-ci", "decline");
    expect(listed()).toEqual([[false, true]]);
  });

  test("tells that a person withdrew the request", () => {
    const { store, requests } = startedFix();
    requests.withdrawQueued("item-a", AFTER);

    expect(store.listFixes().map((fix) => fix.progress.withdrawn)).toEqual([
      true,
    ]);
  });

  test("ends once, with or without a reason", () => {
    const { store, fail } = startedFix();
    store.finishFix(
      "one",
      { state: "gave_up", reason: "fix_not_pushed" },
      AFTER,
    );
    store.finishFix("one", { state: "pushed" }, AFTER);

    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["one", "gave_up", "fix_not_pushed"],
    ]);
    expect(store.listFixes()).toEqual([]);

    db.update(ciRepairs).set({ state: "fixing" }).run();
    store.finishFix("one", { state: "pushed" }, AFTER);
    expect(rowsOf(store.listByOrigin("run-of-item-a"))).toEqual([
      ["one", "pushed", null],
    ]);

    // 終わった先頭がまた落ちたときは、前の依頼を指さない。
    db.update(ciRepairs).set({ state: "superseded" }).run();
    fail("two", HEAD, AFTER);
    expect(
      db.select({ request: ciRepairs.changeRequestId }).from(ciRepairs).all(),
    ).toEqual([{ request: null }]);
  });

  test("goes back to waiting, and its request is withdrawn", () => {
    const { store, requests } = startedFix();

    expect(store.releaseFix("one", AFTER)).toBe(true);

    expect(requests.findQueued("item-a")).toBeUndefined();
    expect(store.listByOrigin("run-of-item-a")).toEqual([
      {
        kind: "repair",
        repair: expect.objectContaining({
          state: "detected",
          cause: null,
          diagnosedAt: null,
        }),
      },
    ]);
    expect(store.releaseFix("one", AFTER)).toBe(false);
  });

  test("is not released once a person added an entry", () => {
    const { store, requests } = startedFix();
    requests.appendToQueued("item-a", [TYPED], 50);

    expect(store.releaseFix("one", AFTER)).toBe(false);

    expect(requests.findQueued("item-a")?.entries).toHaveLength(2);
    expect(store.listFixes().map((fix) => fix.alone)).toEqual([false]);
  });

  test("is not released once its run started", () => {
    const { store, startRun } = startedFix();
    startRun();

    expect(store.releaseFix("one", AFTER)).toBe(false);

    expect(store.listFixes()).toHaveLength(1);
  });
});
