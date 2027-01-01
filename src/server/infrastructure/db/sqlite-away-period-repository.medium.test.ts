import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { sql } from "drizzle-orm";

import type {
  EndAway,
  StartAway,
} from "@/server/application/ports/away-period-repository";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  awayPeriods,
  runs,
  settingChanges,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteAwayPeriodRepository } from "@/server/infrastructure/db/sqlite-away-period-repository";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import {
  migratedTemplate,
  openTestDatabase,
} from "@/server/infrastructure/db/test-database.test-support";

const T0 = new Date("2026-12-20T00:00:00.000Z");
const T1 = new Date("2026-12-20T02:00:00.000Z");
const CLOCK = { now: () => T0 };

let db: AppDatabase;
let unreadable: string[] = [];

beforeEach(() => {
  unreadable = [];
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function repository(database: AppDatabase = db) {
  return createSqliteAwayPeriodRepository(database, {
    entry: "api",
    onUnreadable: (message) => unreadable.push(message),
  });
}

function settings(database: AppDatabase = db) {
  return createSqliteFactorySettingsRepository(database, { clock: CLOCK });
}

function startInput(overrides: Partial<StartAway> = {}): StartAway {
  return {
    id: "away-1",
    at: T0,
    tag: "v0.31.0",
    commit: "a".repeat(40),
    turnsAtStart: [],
    ...overrides,
  };
}

function endInput(overrides: Partial<EndAway> = {}): EndAway {
  return {
    id: "away-1",
    endedAt: T1,
    lastChangeId: 0,
    endTag: "v0.32.0",
    endCommit: "b".repeat(40),
    turns: [],
    workMs: 0,
    costUsd: 0,
    limitedMs: 0,
    scheduledChecks: [],
    ...overrides,
  };
}

// 外部キーの先のタスクを足す。
function addWorkItem(id: string) {
  createSqliteWorkItemRepository(db).add({
    id,
    source: "ui",
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "todo",
    createdAt: T0,
    updatedAt: T0,
  });
}

function addStatusChange(workItemId: string) {
  db.insert(workItemStatusChanges)
    .values({
      workItemId,
      fromStatus: "todo",
      toStatus: "running",
      changedAt: T0,
      runId: null,
      reason: "start",
      actor: "factory",
    })
    .run();
}

function addRun(
  id: string,
  workItemId: string,
  finished: boolean,
  cost: number,
) {
  db.insert(runs)
    .values({
      id,
      workItemId,
      attempt: 1,
      repository: "acme/web",
      branch: "afk/1",
      phase: "implementing",
      fixCount: 0,
      result: finished ? "succeeded" : "running",
      startedAt: T0,
      finishedAt: finished ? T0 : null,
      activeMs: 0,
      costUsd: cost,
    })
    .run();
}

// 離席の行を足すときに、必ず失敗させる。
function failInserts() {
  db.run(
    sql`CREATE TRIGGER fail_away_insert BEFORE INSERT ON away_periods BEGIN SELECT RAISE(ABORT, 'insert refused'); END`,
  );
}

// 離席の行を書き換えるときに、必ず失敗させる。
function failUpdates() {
  db.run(
    sql`CREATE TRIGGER fail_away_update BEFORE UPDATE ON away_periods BEGIN SELECT RAISE(ABORT, 'update refused'); END`,
  );
}

function autoRunRows() {
  return db
    .select()
    .from(settingChanges)
    .all()
    .filter((row) => row.key === "autoRun");
}

describe("start", () => {
  test("turns the auto-run on when it was off", () => {
    repository().start(startInput());

    expect(settings().get().autoRun).toBe(true);
  });

  test("reports that it turned the auto-run on", () => {
    expect(repository().start(startInput()).turnedOnAutoRun).toBe(true);
  });

  test("keeps the id of the history row that turned the auto-run on", () => {
    const { period } = repository().start(startInput());

    expect(period.autoRunChangeId).toBe(autoRunRows()[0]?.id ?? null);
  });

  test("writes the history row as a change through the API entry", () => {
    repository().start(startInput());

    expect(autoRunRows()[0]?.entry).toBe("api");
  });

  test("keeps the auto-run on and records nothing when it was already on", () => {
    settings().update({ autoRun: true }, "api");

    const result = repository().start(startInput());

    expect([result.turnedOnAutoRun, result.period.autoRunChangeId]).toEqual([
      false,
      null,
    ]);
  });

  test("records the time and the version of the start", () => {
    const { period } = repository().start(startInput());

    expect([period.startedAt, period.startTag, period.startCommit]).toEqual([
      T0,
      "v0.31.0",
      "a".repeat(40),
    ]);
  });

  test("records the last id of the history of statuses", () => {
    addWorkItem("item-a");
    addStatusChange("item-a");
    addStatusChange("item-a");

    expect(repository().start(startInput()).period.firstChangeId).toBe(2);
  });

  test("records 0 as the last id when there is no history", () => {
    expect(repository().start(startInput()).period.firstChangeId).toBe(0);
  });

  test("records the items that were a turn at the start", () => {
    const { period } = repository().start(
      startInput({ turnsAtStart: ["item-a", "item-b"] }),
    );

    expect(period.turnsAtStart).toEqual(["item-a", "item-b"]);
  });

  test("records the cost of the runs that had not finished", () => {
    addWorkItem("item-a");
    addRun("run-1", "item-a", false, 1.5);
    addRun("run-2", "item-a", true, 9);

    const { period } = repository().start(startInput());

    expect([...period.costsAtStart]).toEqual([["run-1", 1.5]]);
  });

  test("does not find the open away as one that ended", () => {
    repository().start(startInput());

    expect(repository().findEndedById("away-1")).toBeUndefined();
  });

  test("reports that it started", () => {
    expect(repository().start(startInput()).started).toBe(true);
  });
});

describe("start while an away is open", () => {
  test("returns the open away and changes nothing", () => {
    repository().start(startInput());

    const second = repository().start(
      startInput({ id: "away-2", at: T1, tag: "v9" }),
    );

    expect([second.started, second.period.id, second.period.startedAt]).toEqual(
      [false, "away-1", T0],
    );
  });

  test("keeps a single row", () => {
    repository().start(startInput());
    repository().start(startInput({ id: "away-2" }));

    expect(db.select().from(awayPeriods).all()).toHaveLength(1);
  });

  test("does not turn the auto-run on a second time", () => {
    repository().start(startInput());
    repository().start(startInput({ id: "away-2" }));

    expect(autoRunRows()).toHaveLength(1);
  });

  test("refuses a second open row at the database", () => {
    repository().start(startInput());

    expect(() =>
      db
        .insert(awayPeriods)
        .values({
          id: "away-2",
          startedAt: T0,
          firstChangeId: 0,
          turnsAtStart: "[]",
          costsAtStart: "{}",
        })
        .run(),
    ).toThrow();
  });
});

describe("start that fails halfway", () => {
  test("leaves the auto-run off", () => {
    failInserts();

    expect(() => repository().start(startInput())).toThrow("insert refused");
    expect(settings().get().autoRun).toBe(false);
  });

  test("leaves no history row of the auto-run", () => {
    failInserts();

    expect(() => repository().start(startInput())).toThrow("insert refused");
    expect(autoRunRows()).toEqual([]);
  });

  test("leaves no away", () => {
    failInserts();

    expect(() => repository().start(startInput())).toThrow("insert refused");
    expect(repository().findOpen()).toBeUndefined();
  });
});

describe("end", () => {
  test("turns the auto-run that the away turned on off again", () => {
    repository().start(startInput());

    repository().end(endInput());

    expect(settings().get().autoRun).toBe(false);
  });

  test("reports that it turned the auto-run off", () => {
    repository().start(startInput());

    expect(repository().end(endInput())?.turnedOffAutoRun).toBe(true);
  });

  test("records the end", () => {
    repository().start(startInput());

    const ended = repository().end(
      endInput({
        lastChangeId: 7,
        turns: [
          { workItemId: "item-a", at: T1 },
          { workItemId: "item-b", at: null },
        ],
        workMs: 120_000,
        costUsd: 2.5,
        limitedMs: 60_000,
        scheduledChecks: [{ outcome: "passed", count: 2 }],
      }),
    );

    expect(ended?.period.end).toEqual({
      endedAt: T1,
      lastChangeId: 7,
      endTag: "v0.32.0",
      endCommit: "b".repeat(40),
      turns: [
        { workItemId: "item-a", at: T1 },
        { workItemId: "item-b", at: null },
      ],
      workMs: 120_000,
      costUsd: 2.5,
      limitedMs: 60_000,
      scheduledChecks: [{ outcome: "passed", count: 2 }],
    });
  });

  test("reads back the turns with and without a time", () => {
    repository().start(startInput());
    const turns = [
      { workItemId: "item-a", at: T1 },
      { workItemId: "item-b", at: null },
    ];

    repository().end(endInput({ turns }));

    expect(repository().findEndedById("away-1")?.end.turns).toEqual(turns);
  });

  test("reads back the counts of the scheduled checks", () => {
    repository().start(startInput());
    const scheduledChecks = [
      { outcome: "passed", count: 2 },
      { outcome: "item_added", count: 1 },
    ] as const;

    repository().end(endInput({ scheduledChecks }));

    expect(repository().findEndedById("away-1")?.end.scheduledChecks).toEqual(
      scheduledChecks,
    );
  });

  test("keeps no value when no scheduled check ran", () => {
    repository().start(startInput());

    repository().end(endInput());

    expect(db.select().from(awayPeriods).get()?.scheduledChecks).toBeNull();
    expect(repository().findEndedById("away-1")?.end.scheduledChecks).toEqual(
      [],
    );
  });

  test("closes the open away", () => {
    repository().start(startInput());

    repository().end(endInput());

    expect(repository().findOpen()).toBeUndefined();
  });

  test("leaves the auto-run on when it was on before the away", () => {
    settings().update({ autoRun: true }, "api");
    repository().start(startInput());

    const ended = repository().end(endInput());

    expect([settings().get().autoRun, ended?.turnedOffAutoRun]).toEqual([
      true,
      false,
    ]);
  });

  test("leaves the auto-run off when a person turned it off during the away", () => {
    repository().start(startInput());
    settings().update({ autoRun: false }, "api");
    const rows = autoRunRows().length;

    const ended = repository().end(endInput());

    expect([autoRunRows().length, ended?.turnedOffAutoRun]).toEqual([
      rows,
      false,
    ]);
  });

  test("leaves the auto-run on when a person turned it off and on during the away", () => {
    repository().start(startInput());
    settings().update({ autoRun: false }, "mcp");
    settings().update({ autoRun: true }, "api");

    repository().end(endInput());

    expect(settings().get().autoRun).toBe(true);
  });

  test("ends an away that is not the open one by nothing", () => {
    repository().start(startInput());

    expect(repository().end(endInput({ id: "away-0" }))).toBeUndefined();
  });

  test("keeps the open away when it is asked to end another one", () => {
    repository().start(startInput());

    repository().end(endInput({ id: "away-0" }));

    expect(repository().findOpen()?.id).toBe("away-1");
  });

  test("ends the same away only once", () => {
    repository().start(startInput());
    repository().end(endInput());

    expect(
      repository().end(endInput({ endedAt: new Date(T1.getTime() + 1) })),
    ).toBeUndefined();
  });

  test("keeps the first end when it is asked twice", () => {
    repository().start(startInput());
    repository().end(endInput());
    repository().end(endInput({ endedAt: new Date(T1.getTime() + 1) }));

    expect(repository().findEndedById("away-1")?.end.endedAt).toEqual(T1);
  });

  test("lets a new away start after the end", () => {
    repository().start(startInput());
    repository().end(endInput());

    expect(repository().start(startInput({ id: "away-2" })).started).toBe(true);
  });
});

describe("end that fails halfway", () => {
  test("leaves the auto-run on", () => {
    repository().start(startInput());
    failUpdates();

    expect(() => repository().end(endInput())).toThrow("update refused");
    expect(settings().get().autoRun).toBe(true);
  });

  test("leaves the away open", () => {
    repository().start(startInput());
    failUpdates();

    expect(() => repository().end(endInput())).toThrow("update refused");
    expect(repository().findOpen()?.id).toBe("away-1");
  });

  test("adds no history row of the auto-run", () => {
    repository().start(startInput());
    const rows = autoRunRows().length;
    failUpdates();

    expect(() => repository().end(endInput())).toThrow("update refused");
    expect(autoRunRows()).toHaveLength(rows);
  });
});

describe("after the database is opened again", () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "afktory-away-"));
    path = join(dir, "afk.db");
    db.$client.close();
    writeFileSync(path, migratedTemplate());
    db = openDatabase(path, { backup: false });
  });

  // 外側の `afterEach` より先に流れるので、消す前に、ここで閉じる。2回目の `close` は、何もしない。
  afterEach(() => {
    db.$client.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("still has the open away", () => {
    repository().start(startInput({ turnsAtStart: ["item-a"] }));
    db.$client.close();
    db = openDatabase(path, { backup: false });

    expect(repository().findOpen()?.turnsAtStart).toEqual(["item-a"]);
  });

  test("ends the away that was started before", () => {
    repository().start(startInput());
    db.$client.close();
    db = openDatabase(path, { backup: false });

    expect(repository().end(endInput())?.turnedOffAutoRun).toBe(true);
  });
});

describe("find", () => {
  test("finds nothing before any away", () => {
    expect([
      repository().findOpen(),
      repository().findEndedById("away-1"),
      repository().findLastEnded(),
    ]).toEqual([undefined, undefined, undefined]);
  });

  test("does not take an open away for the last one that ended", () => {
    repository().start(startInput());

    expect(repository().findLastEnded()).toBeUndefined();
  });

  test("finds the away that ended last", () => {
    repository().start(startInput({ id: "away-1" }));
    repository().end(endInput({ id: "away-1", endedAt: T1 }));
    repository().start(startInput({ id: "away-2" }));
    repository().end(
      endInput({ id: "away-2", endedAt: new Date(T1.getTime() + 60_000) }),
    );

    expect(repository().findLastEnded()?.id).toBe("away-2");
  });

  // 2つ目の離席を、1つ目の後に終える。2つ目は、始めと終わりが同じ版である。
  function endSecondAway(overrides: Partial<EndAway>) {
    repository().start(startInput({ id: "away-1" }));
    repository().end(endInput({ id: "away-1", endedAt: T1 }));
    repository().start(startInput({ id: "away-2", tag: "v0.32.0" }));
    repository().end(
      endInput({
        id: "away-2",
        endedAt: new Date(T1.getTime() + 60_000),
        endTag: "v0.32.0",
        ...overrides,
      }),
    );
  }

  test("skips a later away that had no transition and no new version", () => {
    endSecondAway({});

    expect(repository().findLastEnded()?.id).toBe("away-1");
  });

  test("takes a later away that had a transition", () => {
    endSecondAway({ lastChangeId: 1 });

    expect(repository().findLastEnded()?.id).toBe("away-2");
  });

  test("takes a later away that ended on another version", () => {
    endSecondAway({ endTag: "v0.33.0" });

    expect(repository().findLastEnded()?.id).toBe("away-2");
  });

  test("takes a later away in which only scheduled checks ran", () => {
    endSecondAway({ scheduledChecks: [{ outcome: "passed", count: 1 }] });

    expect(repository().findLastEnded()?.id).toBe("away-2");
  });

  test("finds nothing when every away had no transition and no new version", () => {
    repository().start(startInput({ tag: "v0.32.0" }));
    repository().end(endInput({ endTag: "v0.32.0" }));

    expect(repository().findLastEnded()).toBeUndefined();
  });

  test("counts an away that began on an unknown version and ended on a known one", () => {
    repository().start(startInput({ tag: null }));
    repository().end(endInput({ endTag: "v0.32.0" }));

    expect(repository().findLastEnded()?.id).toBe("away-1");
  });

  test("still finds an away that had no transition by its id", () => {
    repository().start(startInput({ tag: "v0.32.0" }));
    repository().end(endInput({ endTag: "v0.32.0" }));

    expect(repository().findEndedById("away-1")?.id).toBe("away-1");
  });

  test("finds nothing for a row that ended without the rest of the end, and says so", () => {
    db.insert(awayPeriods)
      .values({
        id: "away-half",
        startedAt: T0,
        firstChangeId: 0,
        turnsAtStart: "[]",
        costsAtStart: "{}",
        endedAt: T1,
      })
      .run();

    expect([repository().findEndedById("away-half"), unreadable]).toEqual([
      undefined,
      ["Invalid away period row away-half: end invalid_value"],
    ]);
  });

  test("finds nothing for a row whose turns cannot be read, and says so", () => {
    repository().start(startInput());
    repository().end(endInput());
    db.update(awayPeriods).set({ turns: "not json" }).run();

    expect([repository().findEndedById("away-1"), unreadable]).toEqual([
      undefined,
      ["Invalid away period row away-1: turns invalid_value"],
    ]);
  });

  test.each([
    ["is not JSON", "not json"],
    ["has an unknown word", '[{"outcome":"unknown","count":1}]'],
    ["has a count of 0", '[{"outcome":"passed","count":0}]'],
  ])(
    "drops only the counts of the scheduled checks when the value %s, and says so",
    (_, scheduledChecks) => {
      repository().start(startInput());
      repository().end(endInput({ workMs: 5 }));
      db.update(awayPeriods).set({ scheduledChecks }).run();

      const end = repository().findEndedById("away-1")?.end;

      expect([end?.workMs, end?.scheduledChecks, unreadable]).toEqual([
        5,
        [],
        ["Invalid away period row away-1: scheduledChecks invalid_value"],
      ]);
    },
  );

  test("goes on with an open away whose JSON of the start has another shape", () => {
    db.insert(awayPeriods)
      .values({
        id: "away-shape",
        startedAt: T0,
        firstChangeId: 3,
        turnsAtStart: '"item-a"',
        costsAtStart: "[]",
      })
      .run();

    const open = repository().findOpen();

    expect([
      open?.id,
      open?.firstChangeId,
      open?.turnsAtStart,
      [...(open?.costsAtStart ?? [])],
      unreadable,
    ]).toEqual([
      "away-shape",
      3,
      [],
      [],
      [
        "Invalid away period row away-shape: turnsAtStart invalid_value",
        "Invalid away period row away-shape: costsAtStart invalid_value",
      ],
    ]);
  });

  test("goes on with an open away whose JSON of the start is not JSON", () => {
    db.insert(awayPeriods)
      .values({
        id: "away-bad",
        startedAt: T0,
        firstChangeId: 0,
        turnsAtStart: "not json",
        costsAtStart: "{}",
      })
      .run();

    expect(repository().findOpen()?.turnsAtStart).toEqual([]);
  });

  test("ends an open away whose JSON of the start is broken", () => {
    db.insert(awayPeriods)
      .values({
        id: "away-1",
        startedAt: T0,
        firstChangeId: 0,
        turnsAtStart: "not json",
        costsAtStart: "not json",
      })
      .run();

    expect(repository().end(endInput())?.period.end.endedAt).toEqual(T1);
  });
});
