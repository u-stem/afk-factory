import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { ScheduledCheckWrite } from "@/server/application/ports/scheduled-check-store";
import {
  NO_STREAKS,
  SCHEDULED_CHECK_OUTCOMES,
  SCHEDULED_CHECK_RESULTS_KEPT,
  type ScheduledCheckSettlement,
} from "@/server/domain/scheduled-check-round";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { scheduledCheckResults } from "@/server/infrastructure/db/schema";
import { createSqliteAwayPeriodRepository } from "@/server/infrastructure/db/sqlite-away-period-repository";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteScheduledCheckRoundStore } from "@/server/infrastructure/db/sqlite-scheduled-check-round-store";
import { createSqliteScheduledCheckStore } from "@/server/infrastructure/db/sqlite-scheduled-check-store";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-01T09:00:00.000Z");
const DUE = new Date("2026-12-02T00:00:00.000Z");
const NEXT = new Date("2026-12-09T00:00:00.000Z");
const OPTIONS = { clock: { now: () => AT }, entry: "api" } as const;

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function setUp() {
  const products = createSqliteProductRepository(db, OPTIONS);
  const settings = createSqliteScheduledCheckStore(db, OPTIONS);
  const rounds = createSqliteScheduledCheckRoundStore(db);
  products.add({ id: "p1", name: "store", createdAt: AT, updatedAt: AT });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/web",
    githubId: "R_1",
    createdAt: AT,
  });
  const save = (changes: Partial<ScheduledCheckWrite> = {}) =>
    settings.save({
      id: "c1",
      productId: "p1",
      repositoryId: "r1",
      name: "audit",
      enabled: true,
      approvedCommand: "bun audit",
      schedule: { cadence: "weekly", weekday: 1, minuteOfDay: 540 },
      passGhLogin: false,
      nextDueAt: DUE,
      ...changes,
    });
  save();
  const begin = (id: string) =>
    rounds.begin("c1", { id, at: AT, nextDueAt: NEXT });
  const active = () => rounds.listActive()[0];
  const progress = () => rounds.listProgress("p1").get("c1");
  return { products, settings, rounds, save, begin, active, progress };
}

const INTERRUPTED = {
  finishedAt: AT,
  outcome: "interrupted",
  reason: null,
} as const;
const RETRIED: ScheduledCheckSettlement = {
  interruptions: 1,
  networkAttempts: 2,
  unverifiedRounds: 3,
  last: { outcome: "interrupted", reason: null, workItemId: null },
  retryInMs: 0,
  block: "keep",
};
const STREAKS = {
  interruptions: 1,
  networkAttempts: 2,
  unverifiedRounds: 3,
};

describe("a round", () => {
  test("moves the next time and takes away what started it", () => {
    const { rounds, begin, active, progress } = setUp();
    rounds.request("c1", AT);

    begin("a1");

    expect(active()).toEqual({
      id: "c1",
      productId: "p1",
      repositoryId: "r1",
      repository: "acme/web",
      name: "audit",
      approvedCommand: "bun audit",
      schedule: { cadence: "weekly", weekday: 1, minuteOfDay: 540 },
      passGhLogin: false,
      nextDueAt: NEXT,
      requestedAt: null,
      retryAt: null,
      attemptId: "a1",
      streaks: NO_STREAKS,
      block: null,
    });
    expect(progress()?.activity).toBe("running");
  });

  test("does not begin before the folder of the one before is gone", () => {
    const { rounds, begin, active } = setUp();
    begin("a1");
    rounds.settle("a1", RETRIED, AT);

    begin("a2");
    expect(active()?.attemptId).toBe("a1");
    rounds.release("a1");
    begin("a2");
    expect(active()?.attemptId).toBe("a2");
  });

  test("does not begin and takes no request while the check is off", () => {
    const { rounds, save, begin, progress } = setUp();
    save({ enabled: false });
    rounds.request("c1", AT);

    begin("a1");
    expect(rounds.listAttempts()).toEqual([]);
    expect(progress()?.activity).toBeNull();
  });

  test("takes in a request that comes while it runs", () => {
    const { rounds, begin, active } = setUp();
    begin("a1");
    rounds.request("c1", AT);

    expect(active()?.requestedAt).toBeNull();
  });

  test("keeps the result, and the folder to remove", () => {
    const { rounds, begin, active, progress } = setUp();
    begin("a1");
    rounds.settle("a1", RETRIED, AT);

    expect(progress()?.last).toEqual(INTERRUPTED);
    expect(active()?.streaks).toEqual(STREAKS);
    expect(active()?.retryAt).toEqual(AT);
    expect(rounds.listAttempts()).toEqual([
      { id: "a1", repository: "acme/web", running: false, streaks: STREAKS },
    ]);
  });

  test("keeps the last result when nothing ran", () => {
    const { rounds, begin, active, progress } = setUp();
    begin("a1");
    rounds.settle("a1", RETRIED, AT);
    rounds.release("a1");
    begin("a2");
    rounds.settle("a2", { ...RETRIED, ...NO_STREAKS, last: null }, NEXT);

    expect(progress()?.last).toEqual(INTERRUPTED);
    expect(active()?.streaks).toEqual(NO_STREAKS);
  });

  test("tells the time of another try as the next time, when it comes first", () => {
    const { rounds, save, begin, progress } = setUp();
    begin("a1");
    expect(progress()?.nextDueAt).toEqual(NEXT);

    rounds.settle("a1", { ...RETRIED, retryInMs: 60_000 }, AT);
    expect(progress()?.nextDueAt).toEqual(new Date(AT.getTime() + 60_000));

    rounds.settle("a1", { ...RETRIED, retryInMs: 1 }, NEXT);
    expect(progress()?.nextDueAt).toEqual(NEXT);

    save({ nextDueAt: null });
    expect(progress()?.nextDueAt).toEqual(new Date(NEXT.getTime() + 1));
  });

  test("is not tried again when the check was switched off meanwhile", () => {
    const { rounds, save, begin, active, progress } = setUp();
    begin("a1");
    save({ enabled: false });
    expect(rounds.findAttemptSetting("a1")).toBeUndefined();

    rounds.settle("a1", { ...RETRIED, block: "cannot_run" }, AT);
    rounds.release("a1");
    expect(progress()?.last).toEqual(INTERRUPTED);
    save();

    expect(active()?.retryAt).toBeNull();
    expect(active()?.streaks).toEqual(NO_STREAKS);
    expect(active()?.block).toBeNull();
  });

  test("forgets what went on when the check is switched off", () => {
    const { rounds, save, begin, active } = setUp();
    begin("a1");
    rounds.settle("a1", RETRIED, AT);

    save({ enabled: false });
    save();

    expect(active()?.streaks).toEqual(NO_STREAKS);
    expect(active()?.retryAt).toBeNull();
  });

  test.each<[string, (setup: ReturnType<typeof setUp>) => void]>([
    ["its setting", ({ settings }) => void settings.remove("p1", "c1")],
    [
      "its repository",
      ({ products }) => void products.removeRepository("p1", "r1", true),
    ],
  ])("still waits to be cleaned up after %s was removed", (_case, remove) => {
    const context = setUp();
    const { rounds, begin } = context;
    begin("a1");
    remove(context);

    rounds.settle("a1", RETRIED, AT);
    expect(rounds.listAttempts()).toEqual([
      { id: "a1", repository: "acme/web", running: false, streaks: NO_STREAKS },
    ]);

    rounds.release("a1");
    expect(rounds.listAttempts()).toEqual([]);
  });

  test("leaves nothing to clean up when the setting is removed after the folder is gone", () => {
    const { settings, rounds, begin } = setUp();
    begin("a1");
    rounds.settle("a1", RETRIED, AT);
    rounds.release("a1");

    settings.remove("p1", "c1");

    expect(rounds.listAttempts()).toEqual([]);
  });

  test("still waits to be cleaned up after its product was deleted", () => {
    const { products, rounds, begin } = setUp();
    begin("a1");
    products.markDeleted("p1", AT);

    expect(rounds.listActive()).toEqual([]);
    expect(rounds.listAttempts()).toHaveLength(1);
  });
});

describe("a request for a failed CI", () => {
  const FIRST = "a".repeat(40);
  const SECOND = "b".repeat(40);
  const LATER = new Date("2026-12-01T10:00:00.000Z");

  test("makes the check due, as a request of the user does", () => {
    const { rounds, active } = setUp();

    expect(rounds.requestForCiFailure("c1", FIRST, AT)).toBe(true);
    expect(active()?.requestedAt).toEqual(AT);
  });

  test("is taken once for one commit", () => {
    const { rounds, begin, active } = setUp();
    rounds.requestForCiFailure("c1", FIRST, AT);
    begin("a1");
    rounds.settle("a1", { ...RETRIED, retryInMs: null }, AT);
    rounds.release("a1");

    expect(rounds.requestForCiFailure("c1", FIRST, LATER)).toBe(false);
    expect(active()?.requestedAt).toBeNull();
  });

  test("is taken again for another commit", () => {
    const { rounds, active } = setUp();
    rounds.requestForCiFailure("c1", FIRST, AT);

    expect(rounds.requestForCiFailure("c1", SECOND, LATER)).toBe(true);
    expect(active()?.requestedAt).toEqual(LATER);
  });

  test("leaves a running check and its commit alone", () => {
    const { rounds, begin } = setUp();
    begin("a1");

    expect(rounds.requestForCiFailure("c1", FIRST, AT)).toBe(false);
    rounds.settle("a1", { ...RETRIED, retryInMs: null }, AT);
    expect(rounds.requestForCiFailure("c1", FIRST, LATER)).toBe(true);
  });

  test("is not taken while the check is off", () => {
    const { rounds, save } = setUp();
    save({ enabled: false });

    expect(rounds.requestForCiFailure("c1", FIRST, AT)).toBe(false);
  });

  test.each<[string, Partial<ScheduledCheckWrite>[]]>([
    ["approved another command", [{ approvedCommand: "bun outdated" }]],
    ["switched the check off and on", [{ enabled: false }, {}]],
  ])(
    "is taken again for the same commit after the user %s",
    (_case, writes) => {
      const { rounds, save } = setUp();
      rounds.requestForCiFailure("c1", FIRST, AT);
      for (const write of writes) save(write);

      expect(rounds.requestForCiFailure("c1", FIRST, LATER)).toBe(true);
    },
  );
});

describe("the reason to tell the user", () => {
  test("keeps its time while it stays, and forgets both", () => {
    const { rounds, active } = setUp();
    rounds.setConfigBlock("c1", "command_changed", AT);
    rounds.setConfigBlock("c1", "command_changed", DUE);
    expect(active()?.block).toEqual({ reason: "command_changed", since: AT });

    rounds.setConfigBlock("c1", "config_invalid", DUE);
    expect(active()?.block).toEqual({ reason: "config_invalid", since: DUE });

    rounds.clearBlock("c1", "config");
    expect(active()?.block).toBeNull();
  });

  test("is told with how the check went, and outlives a later result", () => {
    const { rounds, begin, progress } = setUp();
    expect(progress()?.block).toBeNull();

    begin("a1");
    rounds.settle("a1", { ...RETRIED, block: "cannot_run" }, AT);
    rounds.settle("a1", RETRIED, DUE);

    expect(progress()?.last).toEqual({ ...INTERRUPTED, finishedAt: DUE });
    expect(progress()?.block).toBe("cannot_run");
  });

  test("comes from a round, keeps its time, and goes with a round", () => {
    const { rounds, begin, active } = setUp();
    begin("a1");
    const settle = (block: ScheduledCheckSettlement["block"], at: Date) =>
      rounds.settle("a1", { ...RETRIED, block }, at);

    settle("cannot_run", AT);
    settle("cannot_run", DUE);
    settle("keep", DUE);
    expect(active()?.block).toEqual({ reason: "cannot_run", since: AT });

    settle(null, DUE);
    expect(active()?.block).toBeNull();
  });

  test.each(["cannot_run", "unverified"] as const)(
    "stays with the config file until it is settled, when a round ends with %s",
    (block) => {
      const { rounds, begin, active } = setUp();
      begin("a1");
      rounds.setConfigBlock("c1", "command_changed", AT);

      rounds.settle("a1", { ...RETRIED, block }, DUE);
      expect(active()?.block).toEqual({ reason: "command_changed", since: AT });

      rounds.settle("a1", { ...RETRIED, block: null }, DUE);
      expect(active()?.block).toBeNull();
    },
  );

  test("stays when only the config file was read, if it came from a round", () => {
    const { rounds, begin, active } = setUp();
    begin("a1");
    const block = { reason: "unverified", since: AT } as const;
    rounds.settle("a1", { ...RETRIED, block: block.reason }, block.since);

    rounds.clearBlock("c1", "config");
    expect(active()?.block).toEqual(block);

    rounds.clearBlock("c1", "all");
    expect(active()?.block).toBeNull();
  });

  test.each([{}, { enabled: false }])(
    "is undone by a decision of the user (%p)",
    (changes) => {
      const { rounds, save, active } = setUp();
      rounds.setConfigBlock("c1", "command_changed", AT);
      save(changes);
      rounds.setConfigBlock("c9", "command_changed", AT);
      save();

      expect(active()?.block).toBeNull();
    },
  );
});

describe("the history of the results", () => {
  const PASSED: ScheduledCheckSettlement = {
    ...NO_STREAKS,
    last: { outcome: "passed", reason: null, workItemId: null },
    retryInMs: null,
    block: null,
  };
  const day = (n: number) => new Date(AT.getTime() + n * 24 * 60 * 60 * 1000);

  // 1回を流し終え、フォルダも片付ける。`during` は、流している間に起きること。
  function setUpRounds() {
    const context = setUp();
    let count = 0;
    const round = (
      settlement: ScheduledCheckSettlement,
      at = AT,
      during: () => void = () => undefined,
    ) => {
      count += 1;
      const id = `round-${count}`;
      context.begin(id);
      during();
      context.rounds.settle(id, settlement, at);
      context.rounds.release(id);
    };
    const outcomes = () =>
      (context.rounds.listResults("p1").get("c1") ?? []).map(
        ({ outcome }) => outcome,
      );
    return { ...context, round, outcomes };
  }

  const rowCount = () => db.select().from(scheduledCheckResults).all().length;

  // 外部キーの先のタスクを足し、それを足した回を流す。
  function addItemRound({ round }: ReturnType<typeof setUpRounds>) {
    const items = createSqliteWorkItemRepository(db);
    items.add({
      id: "w1",
      source: "scheduled_check",
      title: "Fix it",
      kind: "chore",
      description: "",
      productId: "p1",
      repository: "acme/web",
      status: "todo",
      createdAt: AT,
      updatedAt: AT,
    });
    round({
      ...PASSED,
      last: { outcome: "item_added", reason: null, workItemId: "w1" },
    });
    return items;
  }

  test("puts the newest first, one for each time", () => {
    const { rounds, round } = setUpRounds();
    round({
      ...PASSED,
      last: { outcome: "cannot_run", reason: "timed_out", workItemId: null },
    });
    round(PASSED, DUE);

    expect(rounds.listResults("p1").get("c1")).toEqual([
      {
        id: 2,
        finishedAt: DUE,
        outcome: "passed",
        reason: null,
        workItem: null,
      },
      {
        id: 1,
        finishedAt: AT,
        outcome: "cannot_run",
        reason: "timed_out",
        workItem: null,
      },
    ]);
  });

  test.each<[string, (context: ReturnType<typeof setUpRounds>) => void]>([
    ["nothing happens", () => undefined],
    // 続いた回数は 0 に戻るが、同じ予定の流し直しである。
    ["the user saves the check as on", ({ save }) => void save()],
    [
      "the round is postponed",
      ({ round }) => round({ ...RETRIED, last: null }),
    ],
  ])(
    "has one row for the tries of one time, when %s between them",
    (_case, between) => {
      const context = setUpRounds();
      context.round(RETRIED);
      between(context);
      context.round(PASSED, DUE);

      expect(context.outcomes()).toEqual(["passed"]);
      expect(context.progress()?.last?.finishedAt).toEqual(DUE);

      context.round(PASSED, NEXT);
      expect(context.outcomes()).toEqual(["passed", "passed"]);
    },
  );

  test("has one row for the tries of one time, when the user saves the check as on during the second", () => {
    const { round, save, outcomes } = setUpRounds();
    round(RETRIED);
    round(PASSED, DUE, () => void save());

    expect(outcomes()).toEqual(["passed"]);
  });

  test("starts a new row after a round that was skipped", () => {
    const { round, outcomes } = setUpRounds();
    round(RETRIED);
    round({ ...PASSED, last: null });
    round(PASSED, DUE);

    expect(outcomes()).toEqual(["passed", "interrupted"]);
  });

  test("rewrites the same row when the check was switched off during the second try, and then starts a new one", () => {
    const { round, save, outcomes } = setUpRounds();
    round(RETRIED);
    round(RETRIED, DUE, () => void save({ enabled: false }));
    expect(outcomes()).toEqual(["interrupted"]);

    save();
    round(PASSED, NEXT);
    expect(outcomes()).toEqual(["passed", "interrupted"]);
  });

  test("starts a new row when the check was switched off and on while it waited", () => {
    const { round, save, outcomes } = setUpRounds();
    round(RETRIED);
    save({ enabled: false });
    save();
    round(PASSED, DUE);

    expect(outcomes()).toEqual(["passed", "interrupted"]);
  });

  test("starts a new row after the product was deleted and restored while it waited", () => {
    const { products, round, save, outcomes } = setUpRounds();
    round(RETRIED);
    products.markDeleted("p1", AT);
    products.restore("p1");
    save();
    round(PASSED, DUE);

    expect(outcomes()).toEqual(["passed", "interrupted"]);
  });

  test("adds a row when the row to rewrite is gone", () => {
    const { round, outcomes } = setUpRounds();
    round(RETRIED);
    db.delete(scheduledCheckResults).run();
    round(PASSED, DUE);

    expect(outcomes()).toEqual(["passed"]);
  });

  test("comes back with a setting that was deleted and restored", () => {
    const { settings, rounds, round, save } = setUpRounds();
    round(PASSED);
    settings.remove("p1", "c1");
    expect(rounds.listResults("p1").size).toBe(0);

    save({ id: "c2" });

    expect(rounds.listResults("p1").get("c2")).toHaveLength(1);
    expect(rounds.listProgress("p1").get("c2")?.last).toEqual({
      finishedAt: AT,
      outcome: "passed",
      reason: null,
    });
  });

  test("keeps only the latest ones of each check", () => {
    const { rounds, round } = setUpRounds();
    // ほかの登録の結果は、件数に数えない。
    db.insert(scheduledCheckResults)
      .values({
        repositoryId: "r1",
        name: "links",
        outcome: "passed",
        finishedAt: AT,
      })
      .run();
    for (let n = 1; n <= SCHEDULED_CHECK_RESULTS_KEPT + 2; n += 1) {
      round(PASSED, day(n));
    }

    const results = rounds.listResults("p1").get("c1") ?? [];
    expect(results).toHaveLength(SCHEDULED_CHECK_RESULTS_KEPT);
    expect(results.at(-1)?.finishedAt).toEqual(day(3));
    expect(rowCount()).toBe(SCHEDULED_CHECK_RESULTS_KEPT + 1);
  });

  test("keeps every result since the start of an open away until it ends", () => {
    const { rounds, round } = setUpRounds();
    const away = createSqliteAwayPeriodRepository(db, {
      entry: "api",
      onUnreadable: () => undefined,
    });
    round(PASSED, day(0));
    away.start({
      id: "away",
      at: day(1),
      tag: null,
      commit: null,
      turnsAtStart: [],
    });
    // 開始とちょうど同じ時刻の結果も、残す。
    for (let n = 1; n <= SCHEDULED_CHECK_RESULTS_KEPT + 2; n += 1) {
      round(PASSED, day(n));
    }

    expect(rowCount()).toBe(SCHEDULED_CHECK_RESULTS_KEPT + 2);
    // 画面には、残す件数までを出す。
    expect(rounds.listResults("p1").get("c1")).toHaveLength(
      SCHEDULED_CHECK_RESULTS_KEPT,
    );

    away.end({
      id: "away",
      endedAt: day(20),
      lastChangeId: 0,
      endTag: null,
      endCommit: null,
      turns: [],
      workMs: 0,
      costUsd: 0,
      limitedMs: 0,
      scheduledChecks: [],
    });
    expect(rowCount()).toBe(SCHEDULED_CHECK_RESULTS_KEPT);
  });

  test("names the item that a round added, until the item is deleted", () => {
    const context = setUpRounds();
    const items = addItemRound(context);
    const workItem = () =>
      context.rounds.listResults("p1").get("c1")?.[0]?.workItem;
    expect(workItem()).toEqual({ id: "w1", number: 1 });

    items.markDeleted("w1", AT);
    expect(workItem()).toBeNull();

    // 完全に消しても、結果は残る。
    items.purgeDeletedBefore(AT.getTime(), AT.getTime());
    expect(items.findById("w1")).toBeUndefined();
    expect(context.outcomes()).toEqual(["item_added"]);
    expect(workItem()).toBeNull();
  });

  test.each<[string, (context: ReturnType<typeof setUpRounds>) => void]>([
    [
      "repository",
      ({ products }) => void products.removeRepository("p1", "r1", true),
    ],
    [
      "product",
      ({ products }) => {
        products.markDeleted("p1", AT);
        products.purgeDeletedBefore(AT.getTime(), "factory");
      },
    ],
  ])("goes with its %s", (_case, remove) => {
    const context = setUpRounds();
    addItemRound(context);
    // 流し方を消した後も残る結果も、一緒に消す。
    context.settings.remove("p1", "c1");

    remove(context);

    expect(rowCount()).toBe(0);
    expect(db.$client.query("SELECT id FROM repositories").all()).toEqual([]);
  });
});

describe("the words of a result", () => {
  // `failed` は、失敗を分けていなかった前の版が書いた。
  test.each(SCHEDULED_CHECK_OUTCOMES)("are read back (%s)", (outcome) => {
    const { progress } = setUp();
    db.insert(scheduledCheckResults)
      .values({
        repositoryId: "r1",
        name: "audit",
        outcome,
        reason: null,
        finishedAt: AT,
      })
      .run();

    expect(progress()?.last).toEqual({ finishedAt: AT, outcome, reason: null });
  });
});

describe("a row that cannot be read", () => {
  test.each([
    ["a result", { outcome: "odd", reason: null }, "outcome"],
    [
      "a reason of a result",
      { outcome: "cannot_run", reason: "odd" },
      "reason",
    ],
  ])("stops at %s that it does not know", (_case, result, column) => {
    const { rounds } = setUp();
    db.insert(scheduledCheckResults)
      .values({
        repositoryId: "r1",
        name: "audit",
        finishedAt: AT,
        ...result,
      })
      .run();

    expect(() => rounds.listProgress("p1")).toThrow(
      `Invalid scheduled check result row 1: ${column}`,
    );
  });

  test("stops at a reason that it does not know", () => {
    const { rounds } = setUp();
    db.run(
      sql`UPDATE scheduled_checks SET blocked_by = 'odd', blocked_since = 1`,
    );

    expect(() => rounds.listActive()).toThrow(
      "Invalid scheduled check row c1: blocked_by",
    );
  });
});
