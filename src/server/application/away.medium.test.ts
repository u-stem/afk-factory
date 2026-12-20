import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { createAwayState } from "@/server/application/away-state";
import { createAwayReader } from "@/server/application/away-summary";
import type { ListedWorkItem } from "@/server/application/list-work-items";
import { createReturnFromAway } from "@/server/application/return-from-away";
import { createStartAway } from "@/server/application/start-away";
import type { WorkItemStatus } from "@/server/domain/work-item";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  auditProposals,
  products,
  runs,
  settingChanges,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteAwayHistory } from "@/server/infrastructure/db/sqlite-away-history";
import { createSqliteAwayPeriodRepository } from "@/server/infrastructure/db/sqlite-away-period-repository";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqlitePrClaimCheckRepository } from "@/server/infrastructure/db/sqlite-pr-claim-check-repository";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const T0 = new Date("2026-12-20T00:00:00.000Z");
const MINUTE = 60 * 1000;

let db: AppDatabase;
let now: Date;
let version: { commit: string | null; tag: string | null };
let saved: number;
let mayStart: number;
let nextAway: number;

beforeEach(() => {
  db = openDatabase(":memory:");
  now = T0;
  version = { commit: "a".repeat(40), tag: "v0.31.0" };
  saved = 0;
  mayStart = 0;
  nextAway = 1;
  overrides.clear();
});

afterEach(() => {
  db.$client.close();
});

// 離席の始めから、分だけ経った時刻にする。
function setMinutes(minutes: number) {
  now = new Date(T0.getTime() + minutes * MINUTE);
}

const clock = { now: () => now };

const items = () => createSqliteWorkItemRepository(db);
const settings = () => createSqliteFactorySettingsRepository(db, { clock });

// 一覧の項目は、DB の項目に、人の番の材料を足したもの。材料は、テストが差し替える。
const overrides = new Map<string, Partial<ListedWorkItem>>();

function listed(): ListedWorkItem[] {
  const latest = createSqliteRunRepository(db).listLatest(
    items()
      .listUnfinished()
      .map((item) => item.id),
  );
  return items()
    .listUnfinished()
    .map((item) => ({
      ...item,
      run: latest.get(item.id) ?? null,
      effectiveRepository: null,
      startBlocker: null,
      changeRequestQueued: false,
      pullRequestConflicting: false,
      issueChanged: false,
      postMergeProblem: null,
      inputState: null,
      findingFixWait: null,
      stopResume: "none",
      ...overrides.get(item.id),
    }));
}

function build(
  onVersion = () => version,
  productList: ReturnType<typeof createSqliteProductRepository>["list"] = () =>
    createSqliteProductRepository(db, { clock, entry: "api" }).list(),
) {
  const periods = createSqliteAwayPeriodRepository(db, { entry: "api" });
  const reader = createAwayReader({
    listWorkItems: () => ({
      items: listed(),
      doneCount: 0,
      doneCountByProduct: new Map(),
    }),
    workItems: items(),
    products: { list: productList },
    runs: createSqliteRunRepository(db),
    claimChecks: createSqlitePrClaimCheckRepository(db),
    history: createSqliteAwayHistory(db),
    get version() {
      return onVersion();
    },
  });
  return {
    periods,
    reader,
    state: createAwayState({ periods, reader }),
    start: createStartAway({
      periods,
      reader,
      ids: { generate: () => `away-${nextAway++}` },
      clock,
      get version() {
        return onVersion();
      },
      onSaved: () => {
        saved += 1;
      },
      onMayStart: () => {
        mayStart += 1;
      },
    }),
    end: createReturnFromAway({
      periods,
      reader,
      clock,
      onSaved: () => {
        saved += 1;
      },
    }),
  };
}

function addItem(id: string, number: number, status: WorkItemStatus = "todo") {
  items().add({
    id,
    source: "ui",
    title: `Title ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status,
    createdAt: T0,
    updatedAt: T0,
  });
  db.update(workItems).set({ number }).where(eq(workItems.id, id)).run();
}

// 項目を、履歴に行を足して、別の状態へ移す。
function move(
  id: string,
  from: WorkItemStatus,
  to: WorkItemStatus,
  minutes: number,
  reason = "start",
) {
  db.update(workItems).set({ status: to }).where(eq(workItems.id, id)).run();
  db.insert(workItemStatusChanges)
    .values({
      workItemId: id,
      fromStatus: from,
      toStatus: to,
      changedAt: new Date(T0.getTime() + minutes * MINUTE),
      runId: null,
      reason,
      actor: "factory",
    })
    .run();
}

function addRun(
  id: string,
  workItemId: string,
  minutes: number,
  costUsd: number,
  finished = false,
  more: Partial<typeof runs.$inferInsert> = {},
) {
  db.insert(runs)
    .values({
      id,
      workItemId,
      attempt: 1,
      repository: "acme/web",
      branch: `afk/${id}`,
      phase: "implementing",
      fixCount: 0,
      result: finished ? "succeeded" : "running",
      startedAt: new Date(T0.getTime() + minutes * MINUTE),
      finishedAt: finished ? new Date(T0.getTime() + minutes * MINUTE) : null,
      activeMs: 0,
      costUsd,
      ...more,
    })
    .run();
}

function setCost(id: string, costUsd: number) {
  db.update(runs).set({ costUsd }).where(eq(runs.id, id)).run();
}

function autoRunRows() {
  return db
    .select()
    .from(settingChanges)
    .all()
    .filter((row) => row.key === "autoRun");
}

describe("starting an away", () => {
  test("turns the auto-run on and tells the factory to look for work", () => {
    const away = build();

    away.start();

    expect([settings().get().autoRun, saved, mayStart]).toEqual([true, 1, 1]);
  });

  test("tells the screen that the return turns the auto-run off", () => {
    expect(build().start().turnsOffAutoRun).toBe(true);
  });

  test("does not touch the settings when the auto-run was on", () => {
    settings().update({ autoRun: true }, "api");
    const away = build();

    const view = away.start();

    expect([view.turnsOffAutoRun, saved, mayStart]).toEqual([false, 0, 0]);
  });

  test("keeps the first time when it starts twice", () => {
    const away = build();
    const first = away.start();
    setMinutes(30);

    const second = away.start();

    expect([second.id, second.startedAt]).toEqual([first.id, T0]);
  });

  test("changes nothing the second time", () => {
    const away = build();
    away.start();

    away.start();

    expect([autoRunRows().length, saved, mayStart]).toEqual([1, 1, 1]);
  });
});

describe("returning from an away", () => {
  test("turns the auto-run that the away turned on off again", () => {
    const away = build();
    const view = away.start();

    away.end(view.id);

    expect([settings().get().autoRun, saved]).toEqual([false, 2]);
  });

  test("leaves the auto-run on when it was on before", () => {
    settings().update({ autoRun: true }, "api");
    const away = build();
    const view = away.start();

    away.end(view.id);

    expect([settings().get().autoRun, saved]).toEqual([true, 0]);
  });

  test("leaves the auto-run off when a person turned it off during the away", () => {
    const away = build();
    const view = away.start();
    settings().update({ autoRun: false }, "mcp");

    away.end(view.id);

    expect([settings().get().autoRun, autoRunRows().length]).toEqual([
      false,
      2,
    ]);
  });

  test("leaves the auto-run on when a person turned it off and on during the away", () => {
    const away = build();
    const view = away.start();
    settings().update({ autoRun: false }, "mcp");
    settings().update({ autoRun: true }, "api");

    away.end(view.id);

    expect(settings().get().autoRun).toBe(true);
  });

  test("tells the screen not to turn the auto-run off after a person turned it off", () => {
    const away = build();
    away.start();
    settings().update({ autoRun: false }, "mcp");

    expect(away.state.current()?.turnsOffAutoRun).toBe(false);
  });

  test("returns the same summary for the same return twice", () => {
    const away = build();
    const view = away.start();
    setMinutes(60);
    const first = away.end(view.id);
    setMinutes(90);

    expect(away.end(view.id)).toEqual(first);
  });

  test("writes nothing for the second return", () => {
    const away = build();
    const view = away.start();
    away.end(view.id);
    const rows = autoRunRows().length;
    const calls = saved;

    away.end(view.id);

    expect([autoRunRows().length, saved]).toEqual([rows, calls]);
  });

  test("keeps the new away open when an old return arrives", () => {
    const away = build();
    const old = away.start();
    away.end(old.id);
    const current = away.start();

    away.end(old.id);

    expect(away.state.current()?.id).toBe(current.id);
  });

  test("returns the summary of the old away for an old return", () => {
    const away = build();
    const old = away.start();
    setMinutes(10);
    away.end(old.id);
    away.start();

    expect(away.end(old.id)).toMatchObject({
      ok: true,
      summary: { id: old.id },
    });
  });

  test("refuses an id of no away", () => {
    expect(build().end("away-missing")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("refuses the id of an away that has not ended", () => {
    const away = build();
    away.start();

    expect(away.end("away-2")).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("the summary", () => {
  test("lists an item that failed during the away as a turn", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const view = away.start();
    setMinutes(30);
    move("item-a", "running", "failed", 30, "checks_failed");

    const result = away.end(view.id);

    expect(
      result.ok && result.summary.turns.map((row) => row.workItemId),
    ).toEqual(["item-a"]);
  });

  test("leaves out an item that was already a turn at the start", () => {
    addItem("item-a", 1, "failed");
    const away = build();
    const view = away.start();

    const result = away.end(view.id);

    expect(result.ok && result.summary.turns).toEqual([]);
  });

  test("lists an item that finished during the away as progress, newest first", () => {
    addItem("item-a", 1, "running");
    addItem("item-b", 2, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "done", 10);
    move("item-b", "running", "done", 20);
    setMinutes(60);

    const result = away.end(view.id);

    expect(
      result.ok && result.summary.progress.map((row) => row.workItemId),
    ).toEqual(["item-b", "item-a"]);
  });

  test("leaves out a canceled item from the progress", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "done", 10);
    move("item-a", "done", "canceled", 20);

    const result = away.end(view.id);

    expect(result.ok && result.summary.progress).toEqual([]);
  });

  test("counts the same on the screen as in the summary", () => {
    addItem("item-a", 1, "running");
    addItem("item-b", 2, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "done", 10);
    move("item-b", "running", "failed", 20, "checks_failed");
    const counts = away.state.current()?.counts ?? null;

    const result = away.end(view.id);

    expect(
      result.ok
        ? {
            turns: result.summary.turns.length,
            progress: result.summary.progress.length,
          }
        : null,
    ).toEqual(counts);
  });

  test("counts the time and the cost of the away only for the part inside it", () => {
    // 離席の前から進行中で、離席の30分後に終わる実行。始めの費用 1 のうち、離席の分は 2。
    addItem("item-a", 1, "running");
    addRun("run-a", "item-a", -60, 1);
    // 離席の1時間後に始まり、終わりまで進行中の実行。
    addItem("item-b", 2, "todo");
    const away = build();
    const view = away.start();
    setCost("run-a", 3);
    move("item-a", "running", "done", 30);
    move("item-b", "todo", "running", 60);
    addRun("run-b", "item-b", 60, 4);
    setMinutes(120);

    const result = away.end(view.id);

    expect(result.ok && result.summary.work).toEqual({
      workMs: 90 * MINUTE,
      costUsd: 6,
    });
  });

  test("gives no work when nothing ran", () => {
    const away = build();
    const view = away.start();

    const result = away.end(view.id);

    expect(result.ok && result.summary.work).toBeNull();
  });

  test("counts no transition when nothing moved", () => {
    const away = build();
    const view = away.start();

    const result = away.end(view.id);

    expect(result.ok && result.summary.transitions).toBe(0);
  });

  test("adds a notice about the update when the version changed", () => {
    const away = build(() => version);
    const view = away.start();
    version = { commit: "b".repeat(40), tag: "v0.32.0" };

    const result = away.end(view.id);

    expect(result.ok && result.summary.notices).toEqual([
      { kind: "update", from: "v0.31.0", to: "v0.32.0" },
    ]);
  });

  test("adds a notice about the usage limit with the time the run stopped", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "paused", 20, "usage_limit");
    move("item-a", "paused", "running", 50, "usage_limit_reset");
    setMinutes(120);

    const result = away.end(view.id);

    expect(result.ok && result.summary.notices).toEqual([
      { kind: "limit", limitedMs: 30 * MINUTE },
    ]);
  });
});

describe("after an item is deleted for good", () => {
  test("still gives the summary without the row of the item", () => {
    addItem("item-a", 1, "running");
    addItem("item-b", 2, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "done", 10);
    move("item-b", "running", "failed", 20, "checks_failed");
    away.end(view.id);
    // 完全な削除は、履歴の行を先に消す。
    db.delete(workItemStatusChanges)
      .where(eq(workItemStatusChanges.workItemId, "item-a"))
      .run();
    db.delete(workItems).where(eq(workItems.id, "item-a")).run();

    expect(away.state.last()?.progress).toEqual([]);
  });

  test("drops a turn whose item is gone", () => {
    addItem("item-b", 2, "running");
    const away = build();
    const view = away.start();
    move("item-b", "running", "failed", 20, "checks_failed");
    away.end(view.id);
    db.delete(workItemStatusChanges)
      .where(eq(workItemStatusChanges.workItemId, "item-b"))
      .run();
    db.delete(workItems).where(eq(workItems.id, "item-b")).run();

    expect(away.state.last()?.turns).toEqual([]);
  });
});

describe("the last away", () => {
  test("has none before the first return", () => {
    const away = build();
    away.start();

    expect([away.state.last(), away.state.hasLast()]).toEqual([null, false]);
  });

  test("opens again after the return", () => {
    const away = build();
    const view = away.start();
    away.end(view.id);

    expect([away.state.last()?.id, away.state.hasLast()]).toEqual([
      view.id,
      true,
    ]);
  });

  test("has no current away after the return", () => {
    const away = build();
    away.end(away.start().id);

    expect(away.state.current()).toBeNull();
  });
});

// 人の番の行に添える材料。
const SUMMARY_JSON = JSON.stringify({
  fileCount: 3,
  addedLines: 30,
  deletedLines: 4,
  binaryFileCount: 0,
  flags: [],
});

function pullRequestRun(
  id: string,
  workItemId: string,
  prNumber: number,
  riskTier: "low" | "medium" | "high" | null,
) {
  addRun(id, workItemId, -30, 0, true, {
    prNumber,
    prUrl: `https://github.com/acme/web/pull/${prNumber}`,
    changeSummary: riskTier === null ? null : SUMMARY_JSON,
    riskTier,
    riskReasons: riskTier === null ? null : JSON.stringify(["dependencies"]),
  });
}

function turnsOf(away: ReturnType<typeof build>, id: string) {
  const result = away.end(id);
  return result.ok ? result.summary.turns : [];
}

describe("the order of the turns", () => {
  test("puts the kinds in the order of the summary", () => {
    addItem("pr", 1, "running");
    addItem("report", 2, "running");
    addItem("question", 3, "running");
    addItem("failed", 4, "running");
    addItem("merge", 5, "running");
    overrides.set("question", { inputState: "unanswered" });
    overrides.set("merge", { postMergeProblem: "ci_failed" });
    const away = build();
    const view = away.start();
    move("merge", "running", "merge_checking", 10);
    move("failed", "running", "failed", 20, "checks_failed");
    move("question", "running", "awaiting_input", 30);
    move("report", "running", "reported", 40);
    move("pr", "running", "in_review", 50);

    expect(turnsOf(away, view.id).map((row) => row.workItemId)).toEqual([
      "pr",
      "report",
      "question",
      "failed",
      "merge",
    ]);
  });

  test("puts a pull request of a higher risk first", () => {
    for (const [id, number, tier] of [
      ["low", 1, "low"],
      ["none", 2, null],
      ["high", 3, "high"],
      ["medium", 4, "medium"],
    ] as const) {
      addItem(id, number, "running");
      pullRequestRun(`run-${id}`, id, number, tier);
    }
    const away = build();
    const view = away.start();
    for (const [index, id] of ["low", "none", "high", "medium"].entries()) {
      move(id, "running", "in_review", 10 + index);
    }

    expect(turnsOf(away, view.id).map((row) => row.workItemId)).toEqual([
      "high",
      "medium",
      "low",
      "none",
    ]);
  });

  test("puts the newer one first among the same risk", () => {
    addItem("old", 1, "running");
    addItem("new", 2, "running");
    const away = build();
    const view = away.start();
    move("old", "running", "failed", 10, "checks_failed");
    move("new", "running", "failed", 20, "checks_failed");

    expect(turnsOf(away, view.id).map((row) => row.workItemId)).toEqual([
      "new",
      "old",
    ]);
  });

  test("puts an item with no known time last, by number", () => {
    addItem("dated", 1, "running");
    const away = build();
    const view = away.start();
    move("dated", "running", "failed", 10, "checks_failed");
    // 離席の間に足されて、状態の履歴を持たない項目。
    addItem("later-b", 9, "failed");
    addItem("later-a", 8, "failed");

    expect(turnsOf(away, view.id).map((row) => row.workItemId)).toEqual([
      "dated",
      "later-a",
      "later-b",
    ]);
  });

  test("gives no time to an item with no history", () => {
    const away = build();
    const view = away.start();
    addItem("later", 1, "failed");

    expect(turnsOf(away, view.id)[0]?.at).toBeNull();
  });
});

describe("the rows of the summary", () => {
  test("gives the name of the product", () => {
    db.insert(products)
      .values({ id: "product-1", name: "Store", createdAt: T0, updatedAt: T0 })
      .run();
    addItem("item-a", 1, "running");
    db.update(workItems)
      .set({ productId: "product-1" })
      .where(eq(workItems.id, "item-a"))
      .run();
    const away = build();
    const view = away.start();
    move("item-a", "running", "failed", 10, "checks_failed");

    expect(turnsOf(away, view.id)[0]?.productName).toBe("Store");
  });

  test("gives no name for a product that the list does not have", () => {
    db.insert(products)
      .values({ id: "product-1", name: "Store", createdAt: T0, updatedAt: T0 })
      .run();
    addItem("item-a", 1, "running");
    db.update(workItems)
      .set({ productId: "product-1" })
      .where(eq(workItems.id, "item-a"))
      .run();
    const away = build(
      () => version,
      () => [],
    );
    const view = away.start();
    move("item-a", "running", "failed", 10, "checks_failed");

    expect(turnsOf(away, view.id)[0]?.productName).toBeNull();
  });

  test("gives no name for an item without a product", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "failed", 10, "checks_failed");

    expect(turnsOf(away, view.id)[0]?.productName).toBeNull();
  });

  test("gives the pull request, the size and the risk", () => {
    addItem("item-a", 1, "running");
    pullRequestRun("run-a", "item-a", 214, "high");
    const away = build();
    const view = away.start();
    move("item-a", "running", "in_review", 10);

    const row = turnsOf(away, view.id)[0];

    expect([
      row?.pullRequest,
      row?.changeSummary?.fileCount,
      row?.risk?.tier,
    ]).toEqual([
      { number: 214, url: "https://github.com/acme/web/pull/214" },
      3,
      "high",
    ]);
  });

  test("gives no pull request for a run that has a number and no address", () => {
    addItem("item-a", 1, "running");
    addRun("run-a", "item-a", -30, 0, true, { prNumber: 7, prUrl: null });
    const away = build();
    const view = away.start();
    move("item-a", "running", "in_review", 10);

    expect(turnsOf(away, view.id)[0]?.pullRequest).toBeNull();
  });

  test("gives no pull request for an item without a run", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "in_review", 10);

    expect(turnsOf(away, view.id)[0]?.pullRequest).toBeNull();
  });

  test.each([
    ["a claim that the record contradicts", "contradicted", true],
    ["a claim that the record does not support", "unsupported", false],
  ] as const)("marks %s as %p", (_name, verdict, expected) => {
    addItem("item-a", 1, "running");
    pullRequestRun("run-a", "item-a", 1, "low");
    createSqlitePrClaimCheckRepository(db).save(
      "run-a",
      {
        outcome: "complete",
        examined: 1,
        claims: [
          {
            quote: "All the tests pass",
            verdict,
            source: "judge",
            reason: "The log has a failure.",
          },
        ],
      },
      T0,
    );
    const away = build();
    const view = away.start();
    move("item-a", "running", "in_review", 10);

    expect(turnsOf(away, view.id)[0]?.contradicted).toBe(expected);
  });

  test("marks nothing for a pull request that was not checked", () => {
    addItem("item-a", 1, "running");
    pullRequestRun("run-a", "item-a", 1, "low");
    const away = build();
    const view = away.start();
    move("item-a", "running", "in_review", 10);

    expect(turnsOf(away, view.id)[0]?.contradicted).toBe(false);
  });

  test("gives the kind of failure of a failed item", () => {
    addItem("item-a", 1, "running");
    addRun("run-a", "item-a", -30, 0, true, {
      result: "failed",
      failureKind: "checks_failed",
    });
    const away = build();
    const view = away.start();
    move("item-a", "running", "failed", 10, "checks_failed");

    expect(turnsOf(away, view.id)[0]?.failureKind).toBe("checks_failed");
  });

  test("gives no kind of failure for a failed item without a run", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "failed", 10, "checks_failed");

    expect(turnsOf(away, view.id)[0]?.failureKind).toBeNull();
  });

  test("gives the reason of a paused item", () => {
    addItem("item-a", 1, "running");
    addRun("run-a", "item-a", -30, 0, false, {
      result: "paused",
      pauseReason: "ci_files_changed",
    });
    const away = build();
    const view = away.start();
    move("item-a", "running", "paused", 10, "ci_files_changed");

    expect(turnsOf(away, view.id)[0]?.pauseReason).toBe("ci_files_changed");
  });

  test("gives no reason for a paused item without a run", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "paused", 10, "ci_files_changed");

    expect(turnsOf(away, view.id)[0]?.pauseReason).toBeNull();
  });
});

describe("the notice about the update", () => {
  test.each([
    ["the version is the same", "v0.31.0", "v0.31.0"],
    ["the start has no tag", null, "v0.32.0"],
    ["the end has no tag", "v0.31.0", null],
  ] as const)("adds none when %s", (_name, startTag, endTag) => {
    version = { commit: null, tag: startTag };
    const away = build(() => version);
    const view = away.start();
    version = { commit: null, tag: endTag };

    const result = away.end(view.id);

    expect(result.ok && result.summary.notices).toEqual([]);
  });
});

describe("the notice about the proposals", () => {
  test("counts the open proposals made during the away", () => {
    const away = build();
    const view = away.start();
    setMinutes(30);
    db.insert(auditProposals)
      .values({
        title: "Proposal",
        stage: "design",
        treatment: "open",
        createdAt: now,
      })
      .run();
    setMinutes(60);

    const result = away.end(view.id);

    expect(result.ok && result.summary.notices).toEqual([
      { kind: "proposal", count: 1 },
    ]);
  });
});
