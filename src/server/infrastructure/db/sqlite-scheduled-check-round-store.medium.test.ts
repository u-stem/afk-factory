import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { ScheduledCheckWrite } from "@/server/application/ports/scheduled-check-store";
import {
  NO_STREAKS,
  SCHEDULED_CHECK_OUTCOMES,
  type ScheduledCheckSettlement,
} from "@/server/domain/scheduled-check-round";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteScheduledCheckRoundStore } from "@/server/infrastructure/db/sqlite-scheduled-check-round-store";
import { createSqliteScheduledCheckStore } from "@/server/infrastructure/db/sqlite-scheduled-check-store";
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
  last: { outcome: "interrupted", reason: null },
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

describe("the words of a result", () => {
  // `failed` は、失敗を分けていなかった前の版が書いた。
  test.each(SCHEDULED_CHECK_OUTCOMES)("are read back (%s)", (outcome) => {
    const { progress } = setUp();
    db.run(
      sql`UPDATE scheduled_checks SET last_finished_at = ${AT.getTime()}, last_outcome = ${outcome}`,
    );

    expect(progress()?.last).toEqual({ finishedAt: AT, outcome, reason: null });
  });
});

describe("a row that cannot be read", () => {
  test("stops at a result that it does not know", () => {
    const { rounds } = setUp();
    db.run(
      sql`UPDATE scheduled_checks SET last_finished_at = 1, last_outcome = 'odd'`,
    );

    expect(() => rounds.listProgress("p1")).toThrow(
      "Invalid scheduled check row c1: last_outcome",
    );
  });

  test("stops at a reason of a result that it does not know", () => {
    const { rounds } = setUp();
    db.run(
      sql`UPDATE scheduled_checks SET last_finished_at = 1, last_outcome = 'cannot_run', last_reason = 'odd'`,
    );

    expect(() => rounds.listProgress("p1")).toThrow(
      "Invalid scheduled check row c1: last_reason",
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
