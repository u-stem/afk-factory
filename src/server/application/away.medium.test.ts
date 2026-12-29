import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { createAwayState } from "@/server/application/away-state";
import { createAwayReader } from "@/server/application/away-summary";
import type { ListedWorkItem } from "@/server/application/list-work-items";
import type { AwayHistory } from "@/server/application/ports/away-history";
import type { RunRepository } from "@/server/application/ports/run-repository";
import { createReturnFromAway } from "@/server/application/return-from-away";
import { createStartAway } from "@/server/application/start-away";
import { humanTurnOf } from "@/server/domain/human-turn";
import type { WorkItemStatus } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditDefects,
  auditProposals,
  awayPeriods,
  products,
  repositories,
  runs,
  scheduledCheckResults,
  settingChanges,
  workItems,
  workItemSplits,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteAwayHistory } from "@/server/infrastructure/db/sqlite-away-history";
import { createSqliteAwayPeriodRepository } from "@/server/infrastructure/db/sqlite-away-period-repository";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqlitePrClaimCheckRepository } from "@/server/infrastructure/db/sqlite-pr-claim-check-repository";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { createSqliteWorkItemSplitRepository } from "@/server/infrastructure/db/sqlite-work-item-split-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const T0 = new Date("2026-12-20T00:00:00.000Z");
const MINUTE = 60 * 1000;

let db: AppDatabase;
let now: Date;
let version: { commit: string | null; tag: string | null };
let saved: number;
let mayStart: number;
let nextAway: number;

beforeEach(() => {
  db = openTestDatabase();
  now = T0;
  version = { commit: "a".repeat(40), tag: "v0.31.0" };
  saved = 0;
  mayStart = 0;
  nextAway = 1;
  overrides.clear();
  awaitingPost.clear();
  errors = [];
  unreadable = [];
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

// 一覧のタスクは、DB のタスクに、人の番の材料を足したもの。材料は、テストが差し替える。
const overrides = new Map<string, Partial<ListedWorkItem>>();

function listed(): ListedWorkItem[] {
  const latest = createSqliteRunRepository(db).listLatest(
    items()
      .listUnfinished()
      .map((item) => item.id),
  );
  return items()
    .listUnfinished()
    .map((item) => {
      const listedItem = {
        ...item,
        run: latest.get(item.id) ?? null,
        effectiveRepository: null,
        startBlocker: null,
        changeRequestQueued: false,
        pullRequestConflicting: false,
        pullRequestCiFailed: false,
        issueChanged: false,
        postMergeProblem: null,
        childrenProgress: null,
        splitParent: false,
        inputState: null,
        findingFixWait: null,
        continuationWait: null,
        findingFixOrigin: null,
        blockedBy: [],
        factoryWait: null,
        cautioned: false,
        stopResume: "none" as const,
        ...overrides.get(item.id),
      };
      // 投稿が片づくのを待つレビューは、一覧が人の番から外す(`createListWorkItems`)。
      return {
        ...listedItem,
        turn: awaitingPost.has(item.id) ? null : humanTurnOf(listedItem),
      };
    });
}

// 読みの失敗と、読めない行の記録。
let errors: unknown[] = [];
let unreadable: string[] = [];
// 投稿が片づくのを待つレビューのタスク。
const awaitingPost = new Set<string>();

type BuildOptions = {
  readonly productList?: ReturnType<
    typeof createSqliteProductRepository
  >["list"];
  /** 実際の読みの一部を、差し替える。 */
  readonly history?: (real: AwayHistory) => AwayHistory;
  readonly listWorkItems?: () => ReturnType<typeof listedAll>;
  readonly runs?: (
    real: RunRepository,
  ) => Pick<RunRepository, "listByWorkItem">;
};

function listedAll() {
  return { items: listed(), doneCount: 0, doneCountByProduct: new Map() };
}

function build(options: BuildOptions = {}) {
  const onVersion = () => version;
  const productList =
    options.productList ??
    (() => createSqliteProductRepository(db, { clock, entry: "api" }).list());
  const periods = createSqliteAwayPeriodRepository(db, {
    entry: "api",
    onUnreadable: (message) => unreadable.push(message),
  });
  const realHistory = createSqliteAwayHistory(db, {
    onUnreadable: (message) => unreadable.push(message),
  });
  const reader = createAwayReader({
    listWorkItems: options.listWorkItems ?? listedAll,
    products: { list: productList },
    runs:
      options.runs?.(createSqliteRunRepository(db)) ??
      createSqliteRunRepository(db),
    claimChecks: createSqlitePrClaimCheckRepository(db),
    splits: createSqliteWorkItemSplitRepository(db),
    history: options.history?.(realHistory) ?? realHistory,
    get version() {
      return onVersion();
    },
    onError: (error) => errors.push(error),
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

// タスクを、履歴に行を足して、別の状態へ移す。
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

  test("tells which of the finished items was split into children", () => {
    addItem("item-a", 1, "awaiting_children");
    addItem("item-b", 2, "running");
    addRun("run-a", "item-a", 1, 0, true);
    db.insert(workItemSplits)
      .values({
        parentId: "item-a",
        runId: "run-a",
        approvedDigest: "digest-1",
        createdAt: T0,
      })
      .run();
    const away = build();
    const view = away.start();
    move("item-a", "awaiting_children", "done", 10, "children_done");
    move("item-b", "running", "done", 20);
    setMinutes(60);

    const result = away.end(view.id);

    expect(
      result.ok &&
        result.summary.progress.map((row) => [row.workItemId, row.splitParent]),
    ).toEqual([
      ["item-b", false],
      ["item-a", true],
    ]);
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

  test("leaves out an item that went back for a re-review from the progress", () => {
    addItem("item-a", 1, "reported");
    const away = build();
    const view = away.start();
    move("item-a", "reported", "done", 10, "review_nits_fixed");
    move("item-a", "done", "todo", 20, "rereview_requested");

    const result = away.end(view.id);

    expect(result.ok && result.summary.progress).toEqual([]);
  });

  test("leaves out an item that went back for a re-review after the return", () => {
    addItem("item-a", 1, "reported");
    const away = build();
    const view = away.start();
    move("item-a", "reported", "done", 10, "review_nits_fixed");
    away.end(view.id);
    move("item-a", "done", "todo", 20, "rereview_requested");

    expect(away.state.last()?.progress).toEqual([]);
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
    const away = build();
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

  test("leaves out a turn that a person dealt with after the return", () => {
    addItem("a", 1, "running");
    addItem("b", 2, "running");
    const away = build();
    const { id } = away.start();
    move("a", "running", "failed", 10, "run_failed");
    move("b", "running", "failed", 20, "run_failed");
    setMinutes(60);
    away.end(id);
    move("a", "failed", "todo", 70, "retry");

    expect(away.state.last()?.turns.map((row) => row.workItemId)).toEqual([
      "b",
    ]);
  });

  test("opens again after a return in which a status moved", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "in_review", 10);
    away.end(view.id);

    expect([away.state.last()?.id, away.state.hasLast()]).toEqual([
      view.id,
      true,
    ]);
  });

  test("opens again after a return on another version", () => {
    const away = build();
    const view = away.start();
    version = { tag: "v0.32.0", commit: "b".repeat(40) };
    away.end(view.id);

    expect([away.state.last()?.id, away.state.hasLast()]).toEqual([
      view.id,
      true,
    ]);
  });

  test("does not open again a return in which nothing happened", () => {
    const away = build();
    away.end(away.start().id);

    expect([away.state.last(), away.state.hasLast()]).toEqual([null, false]);
  });

  test("keeps the earlier away that had something, after a short one", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const first = away.start();
    move("item-a", "running", "in_review", 10);
    away.end(first.id);
    away.end(away.start().id);

    expect(away.state.last()?.id).toBe(first.id);
  });

  test("has no current away after the return", () => {
    const away = build();
    away.end(away.start().id);

    expect(away.state.current()).toBeNull();
  });
});

// 人の番の行に添える材料。
const SUMMARY = {
  fileCount: 3,
  addedLines: 30,
  deletedLines: 4,
  binaryFileCount: 0,
  productionLines: null,
};

function pullRequestRun(
  id: string,
  workItemId: string,
  prNumber: number,
  cautioned: boolean | null,
) {
  addRun(id, workItemId, -30, 0, true, {
    prNumber,
    prUrl: `https://github.com/acme/web/pull/${prNumber}`,
    changeSummary:
      cautioned === null
        ? null
        : JSON.stringify({
            ...SUMMARY,
            flags: cautioned ? [{ kind: "dependencies", count: 1 }] : [],
          }),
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

  test("puts a pull request that needs caution first", () => {
    for (const [id, number, cautioned] of [
      ["cautioned", 1, true],
      ["plain", 2, false],
      ["unrecorded", 3, null],
    ] as const) {
      addItem(id, number, "running");
      pullRequestRun(`run-${id}`, id, number, cautioned);
    }
    const away = build();
    const view = away.start();
    for (const [index, id] of ["cautioned", "plain", "unrecorded"].entries()) {
      move(id, "running", "in_review", 10 + index);
    }

    expect(turnsOf(away, view.id).map((row) => row.workItemId)).toEqual([
      "cautioned",
      "unrecorded",
      "plain",
    ]);
  });

  test("puts the newer one first otherwise", () => {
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
    // 離席の間に足されて、状態の履歴を持たないタスク。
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
    const away = build({ productList: () => [] });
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

  test("gives the pull request, the size and the changes that need caution", () => {
    addItem("item-a", 1, "running");
    pullRequestRun("run-a", "item-a", 214, true);
    const away = build();
    const view = away.start();
    move("item-a", "running", "in_review", 10);

    const row = turnsOf(away, view.id)[0];

    expect([
      row?.pullRequest,
      row?.changeSummary?.fileCount,
      row?.changeSummary?.flags,
    ]).toEqual([
      { number: 214, url: "https://github.com/acme/web/pull/214" },
      3,
      [{ kind: "dependencies", count: 1 }],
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
    pullRequestRun("run-a", "item-a", 1, false);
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
    pullRequestRun("run-a", "item-a", 1, false);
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

  test.each(["ci_failed", "ci_pending"] as const)(
    "gives the problem %s of the merge check of an item that waits for a person",
    (problem) => {
      addItem("item-a", 1, "running");
      overrides.set("item-a", { postMergeProblem: problem });
      const away = build();
      const view = away.start();
      move("item-a", "running", "merge_checking", 10);

      expect(turnsOf(away, view.id)[0]?.postMergeProblem).toBe(problem);
    },
  );

  test("gives no problem for an item that is not in a merge check", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "failed", 10, "checks_failed");

    expect(turnsOf(away, view.id)[0]?.postMergeProblem).toBeNull();
  });

  test("gives the problem again when the summary is opened again", () => {
    addItem("item-a", 1, "running");
    overrides.set("item-a", { postMergeProblem: "ci_failed" });
    const away = build();
    const view = away.start();
    move("item-a", "running", "merge_checking", 10);
    away.end(view.id);

    expect(away.state.last()?.turns[0]?.postMergeProblem).toBe("ci_failed");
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
    const away = build();
    const view = away.start();
    version = { commit: null, tag: endTag };

    const result = away.end(view.id);

    expect(result.ok && result.summary.notices).toEqual([]);
  });
});

describe("the notice about the defects", () => {
  test("counts the open defects that the audits found during the away", () => {
    addItem("audit", 1, "running");
    const away = build();
    const view = away.start();
    setMinutes(30);
    db.insert(auditDefects)
      .values({
        workItemId: "audit",
        severity: "moderate",
        treatment: "open",
        title: "Defect",
        body: "",
        referenceLines: "[]",
        createdAt: now,
      })
      .run();
    setMinutes(60);

    const result = away.end(view.id);

    expect(result.ok && result.summary.notices).toEqual([
      { kind: "defect", count: 1 },
    ]);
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

describe("the notice about the scheduled checks", () => {
  // 登録ごとに、分の時刻に終えた結果を足す。
  function addResult(outcome: string, minutes: number, name = "audit") {
    db.insert(products)
      .values({ id: "p1", name: "Store", createdAt: T0, updatedAt: T0 })
      .onConflictDoNothing()
      .run();
    db.insert(repositories)
      .values({
        id: "r1",
        productId: "p1",
        fullName: "acme/web",
        createdAt: T0,
      })
      .onConflictDoNothing()
      .run();
    db.insert(scheduledCheckResults)
      .values({
        repositoryId: "r1",
        name,
        outcome,
        finishedAt: new Date(T0.getTime() + minutes * MINUTE),
      })
      .run();
  }

  test("counts the results of the away without the rounds that only waited", () => {
    addResult("failed", -1);
    const away = build();
    const view = away.start();
    addResult("item_added", 10);
    addResult("passed", 20, "links");
    addResult("previous_open", 30);
    addResult("passed", 40, "links");
    setMinutes(60);

    const result = away.end(view.id);

    expect(result.ok && result.summary.notices).toEqual([
      {
        kind: "scheduled_checks",
        counts: [
          { outcome: "passed", count: 2 },
          { outcome: "item_added", count: 1 },
        ],
      },
    ]);
  });

  test("has none when every round only waited", () => {
    const away = build();
    const view = away.start();
    addResult("previous_open", 30);
    setMinutes(60);

    const result = away.end(view.id);

    expect(result.ok && result.summary.notices).toEqual([]);
    expect(away.state.hasLast()).toBe(false);
  });

  test("opens again with the same counts after the old results are gone", () => {
    const away = build();
    const view = away.start();
    // 離席の間は消さない、残す件数(10件)を超える数の結果。
    for (let minutes = 1; minutes <= 15; minutes += 1) {
      addResult("passed", minutes);
    }
    setMinutes(60);
    away.end(view.id);
    // 離席を終えると、残す件数を超えた結果は消える。後の掃除で、すべて消えることもある。
    expect(db.select().from(scheduledCheckResults).all()).toHaveLength(10);
    db.delete(scheduledCheckResults).run();

    expect(away.state.last()?.notices).toEqual([
      { kind: "scheduled_checks", counts: [{ outcome: "passed", count: 15 }] },
    ]);
  });

  test("ends the away without the notice when the results cannot be read", () => {
    const away = build({
      history: (real) => ({ ...real, scheduledCheckOutcomes: boom }),
    });
    const view = away.start();
    addResult("passed", 10);
    setMinutes(60);

    const result = away.end(view.id);

    expect(result.ok && result.summary.notices).toEqual([]);
    expect(errors).toHaveLength(1);
  });
});

function boom(): never {
  throw new Error("boom");
}

describe("a read that fails", () => {
  test("keeps the away going with the counts at 0 when the counts cannot be read", () => {
    const away = build({
      history: (real) => ({ ...real, statusChanges: boom }),
    });
    const started = away.start();

    expect(away.state.current()).toEqual({
      id: started.id,
      startedAt: T0,
      turnsOffAutoRun: true,
      counts: { turns: 0, progress: 0 },
    });
  });

  test("records the failure of the counts", () => {
    const away = build({
      history: (real) => ({ ...real, statusChanges: boom }),
    });
    away.start();

    expect(errors).toHaveLength(1);
  });

  test("says that the return does not turn the auto-run off when that cannot be read", () => {
    const away = build({
      history: (real) => ({ ...real, latestAutoRunChangeId: boom }),
    });
    away.start();

    expect(away.state.current()?.turnsOffAutoRun).toBe(false);
  });

  test("starts an away when the turns of the person cannot be read", () => {
    const away = build({ listWorkItems: boom });

    expect(away.start().id).toBe("away-1");
    expect(away.periods.findOpen()?.turnsAtStart).toEqual([]);
  });

  test("ends the away and turns the auto-run off when nothing can be read", () => {
    const away = build({
      listWorkItems: boom,
      history: (real) => ({
        ...real,
        maxStatusChangeId: boom,
        statusChanges: boom,
        runCosts: boom,
        autoRunOffAt: boom,
        openProposalCount: boom,
        openDefectCount: boom,
        scheduledCheckOutcomes: boom,
        liveItems: boom,
      }),
      productList: boom,
    });
    const view = away.start();
    addItem("item-a", 1, "running");
    // 始めの後に足したタスクの状態が移っても、読めない。
    move("item-a", "running", "failed", 10, "checks_failed");

    const result = away.end(view.id);

    expect([settings().get().autoRun, result]).toEqual([
      false,
      {
        ok: true,
        summary: {
          id: view.id,
          startedAt: T0,
          endedAt: T0,
          turns: [],
          progress: [],
          notices: [],
          work: null,
          transitions: 0,
        },
      },
    ]);
  });

  test("records the next change id of the start when the last one cannot be read", () => {
    const away = build({
      history: (real) => ({ ...real, maxStatusChangeId: boom }),
    });
    const view = away.start();
    away.end(view.id);

    expect(away.periods.findEndedById(view.id)?.end.lastChangeId).toBe(0);
  });

  test("gives the summary when the notices and the changes cannot be read", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "done", 10);
    away.end(view.id);
    const again = build({
      history: (real) => ({
        ...real,
        statusChanges: boom,
        liveItems: boom,
        openProposalCount: boom,
        openDefectCount: boom,
      }),
    });

    expect(again.state.last()).toMatchObject({
      turns: [],
      progress: [],
      notices: [],
      transitions: 0,
    });
  });

  test("keeps the turns of the return when the list cannot be read later", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "failed", 30, "checks_failed");
    away.end(view.id);
    const again = build({ listWorkItems: boom });

    expect(again.state.last()?.turns.map((row) => row.workItemId)).toEqual([
      "item-a",
    ]);
  });

  test("leaves out only the row of the item whose runs cannot be read", () => {
    addItem("item-a", 1, "running");
    addItem("item-b", 2, "running");
    const away = build({
      runs: (real) => ({
        listByWorkItem: (id) =>
          id === "item-a" ? boom() : real.listByWorkItem(id),
      }),
    });
    const view = away.start();
    move("item-a", "running", "failed", 10, "checks_failed");
    move("item-b", "running", "failed", 20, "checks_failed");

    expect(turnsOf(away, view.id).map((row) => row.workItemId)).toEqual([
      "item-b",
    ]);
  });

  test("reads the summary with no product names when the products cannot be read", () => {
    addItem("item-a", 1, "running");
    const away = build({ productList: boom });
    const view = away.start();
    move("item-a", "running", "failed", 10, "checks_failed");

    expect(turnsOf(away, view.id)[0]?.productName).toBeNull();
  });

  test("goes on when the start of an open away has broken JSON", () => {
    db.insert(awayPeriods)
      .values({
        id: "0194a1b2-0000-7000-8000-000000000001",
        startedAt: T0,
        firstChangeId: 0,
        autoRunChangeId: null,
        turnsAtStart: "not json",
        costsAtStart: "not json",
      })
      .run();
    const away = build();

    expect(away.state.current()?.counts).toEqual({ turns: 0, progress: 0 });
    expect(away.end("0194a1b2-0000-7000-8000-000000000001").ok).toBe(true);
  });

  test("turns the auto-run off after a start with broken JSON that it had turned on", () => {
    const away = build();
    const view = away.start();
    db.update(awayPeriods).set({ turnsAtStart: "not json" }).run();

    away.end(view.id);

    expect(settings().get().autoRun).toBe(false);
  });

  test("answers null and false when the last away cannot be read", () => {
    const away = build();
    const view = away.start();
    away.end(view.id);
    db.update(awayPeriods).set({ turns: "not json" }).run();

    expect([away.state.last(), away.state.hasLast()]).toEqual([null, false]);
  });
});

describe("a clock that goes back", () => {
  test("ends the away at the time it started", () => {
    const away = build();
    const view = away.start();
    now = new Date(T0.getTime() - 60 * MINUTE);

    const result = away.end(view.id);

    expect(result.ok && result.summary.endedAt).toEqual(T0);
  });

  test("gives a time of work and a limit that are not negative", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "paused", 10, "usage_limit");
    now = new Date(T0.getTime() - 60 * MINUTE);

    away.end(view.id);

    const end = away.periods.findEndedById(view.id)?.end;
    expect([end?.workMs, end?.limitedMs]).toEqual([0, 0]);
  });
});

describe("a clean review that waits for the post", () => {
  test("is not a turn", () => {
    addItem("item-a", 1, "running");
    awaitingPost.add("item-a");
    const away = build();
    const view = away.start();
    move("item-a", "running", "reported", 10);

    expect(turnsOf(away, view.id)).toEqual([]);
  });

  test("is left out of the counts", () => {
    addItem("item-a", 1, "running");
    awaitingPost.add("item-a");
    const away = build();
    away.start();
    move("item-a", "running", "reported", 10);

    expect(away.state.current()?.counts.turns).toBe(0);
  });

  test("is a turn once the post no longer waits", () => {
    addItem("item-a", 1, "running");
    const away = build();
    const view = away.start();
    move("item-a", "running", "reported", 10);

    expect(turnsOf(away, view.id)).toHaveLength(1);
  });
});

describe("the counts of the progress", () => {
  test("leave out a canceled item and a deleted item", () => {
    addItem("item-a", 1, "running");
    addItem("item-b", 2, "running");
    addItem("item-c", 3, "running");
    const away = build();
    away.start();
    move("item-a", "running", "done", 10);
    move("item-b", "running", "done", 20);
    move("item-b", "done", "canceled", 25);
    move("item-c", "running", "done", 30);
    db.update(workItems)
      .set({ deletedAt: T0 })
      .where(eq(workItems.id, "item-c"))
      .run();

    expect(away.state.current()?.counts.progress).toBe(1);
  });

  test("leave out an item that went back for a re-review", () => {
    addItem("item-a", 1, "running");
    addItem("item-b", 2, "reported");
    const away = build();
    away.start();
    move("item-a", "running", "merge_checking", 10);
    move("item-b", "reported", "done", 20, "review_nits_fixed");
    move("item-b", "done", "todo", 25, "rereview_requested");

    expect(away.state.current()?.counts.progress).toBe(1);
  });
});

describe("the history that the counts read", () => {
  // 履歴を読んだ範囲(始めの ID の後、終わりの ID まで)を記録する。
  function spied() {
    const ranges: [number, number][] = [];
    const away = build({
      history: (real) => ({
        ...real,
        statusChanges: (afterId, uptoId) => {
          ranges.push([afterId, uptoId]);
          return real.statusChanges(afterId, uptoId);
        },
      }),
    });
    return { away, ranges };
  }

  test("reads only the rows that were added since the last read", () => {
    addItem("item-a", 1, "running");
    addItem("item-b", 2, "running");
    const { away, ranges } = spied();
    away.start();
    move("item-a", "running", "done", 10);
    away.state.current();
    move("item-b", "running", "done", 20);

    away.state.current();

    expect(ranges).toEqual([
      [0, 0],
      [0, 1],
      [1, 2],
    ]);
  });

  test("counts the same as it did when it read every row", () => {
    addItem("item-a", 1, "running");
    addItem("item-b", 2, "running");
    const { away } = spied();
    away.start();
    move("item-a", "running", "done", 10);
    away.state.current();
    move("item-b", "running", "failed", 20, "checks_failed");

    expect(away.state.current()?.counts).toEqual({ turns: 1, progress: 1 });
  });

  test("reads again from the start when the rows were removed", () => {
    addItem("item-a", 1, "running");
    const { away, ranges } = spied();
    away.start();
    move("item-a", "running", "done", 10);
    away.state.current();
    db.delete(workItemStatusChanges).run();

    away.state.current();

    expect(ranges.at(-1)).toEqual([0, 0]);
  });

  test("reads from the start for another away", () => {
    const { away, ranges } = spied();
    const first = away.start();
    away.state.current();
    away.end(first.id);
    away.start();
    ranges.length = 0;

    away.state.current();

    expect(ranges).toEqual([[0, 0]]);
  });
});
