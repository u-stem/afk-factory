import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewRun } from "@/server/application/ports/run-repository";
import type { ConfigDraft } from "@/server/domain/config-draft";
import type { VerificationRecord } from "@/server/domain/preparation-verification";
import type { SetupApproval, SetupNotice } from "@/server/domain/setup-run";
import type { NewWorkItem } from "@/server/domain/work-item";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const STARTED_AT = new Date("2026-12-01T09:00:00.123Z");
const FINISHED_AT = new Date("2026-12-01T09:30:00.456Z");

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.$client.close();
});

// 外部キーの先の作業項目を足す。
function addWorkItem(id: string, status: NewWorkItem["status"] = "todo") {
  createSqliteWorkItemRepository(db).add({
    id,
    source: "ui",
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status,
    createdAt: STARTED_AT,
    updatedAt: STARTED_AT,
  });
}

function newRun(id: string, overrides: Partial<NewRun> = {}): NewRun {
  return {
    id,
    workItemId: "item-a",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: STARTED_AT,
    ...overrides,
  };
}

// 成功して PR を付けた実行を作る。
function addSucceededRun(id: string, workItemId: string) {
  const repository = createSqliteRunRepository(db);
  repository.add(newRun(id, { workItemId }));
  repository.update(id, {
    result: "succeeded",
    prNumber: 7,
    prUrl: "https://github.com/acme/web/pull/7",
  });
}

describe("createSqliteRunRepository", () => {
  test("reads back an added run with the initial values", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);

    repository.add(newRun("run-1"));

    expect(repository.findById("run-1")).toEqual({
      ...newRun("run-1"),
      startSha: null,
      phase: "preparing",
      fixCount: 0,
      result: "running",
      failureKind: null,
      failureDetail: null,
      failedCheck: null,
      finishedAt: null,
      activeMs: 0,
      costUsd: 0,
      sessionId: null,
      prNumber: null,
      prUrl: null,
      extensions: null,
      pauseReason: null,
      pausedAt: null,
      resumeAt: null,
      resumeRequestedAt: null,
      pausedMs: 0,
      defaultBranch: null,
      heldSha: null,
      heldAt: null,
      pushAllowedSha: null,
      pushAllowedAt: null,
      closeReason: null,
      humanCommitCount: null,
      setupDraft: null,
      setupVersion: 0,
      setupApproval: null,
      setupNotice: null,
      setupVerification: null,
    });
  });

  test("returns undefined for a missing run", () => {
    const repository = createSqliteRunRepository(db);

    expect(repository.findById("missing")).toBeUndefined();
  });

  test("finds the run whose result is running", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { result: "failed" });
    repository.add(newRun("run-2", { attempt: 2 }));

    expect(repository.findRunning()?.id).toBe("run-2");
  });

  test("lists every running run from the oldest", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(
      newRun("run-2", { workItemId: "item-b", startedAt: FINISHED_AT }),
    );
    repository.add(newRun("run-1"));
    repository.add(newRun("run-3", { attempt: 2 }));
    repository.update("run-3", { result: "failed" });

    expect(repository.listRunning().map((run) => run.id)).toEqual([
      "run-1",
      "run-2",
    ]);
  });

  test("finds the oldest running run when several are running", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(
      newRun("run-1", { workItemId: "item-b", startedAt: FINISHED_AT }),
    );
    repository.add(newRun("run-2"));

    expect(repository.findRunning()?.id).toBe("run-2");
  });

  test("breaks a tie of the start time by the ID when finding the running run", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-b", { workItemId: "item-b" }));
    repository.add(newRun("run-a"));

    expect(repository.findRunning()?.id).toBe("run-a");
  });

  test("returns undefined when no run is running", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { result: "succeeded" });

    expect(repository.findRunning()).toBeUndefined();
  });

  test("lists the runs of a work item from the newest", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("old", { startedAt: new Date(1000) }));
    repository.add(newRun("new", { startedAt: new Date(3000) }));
    repository.add(newRun("middle", { startedAt: new Date(2000) }));
    repository.add(newRun("other", { workItemId: "item-b" }));

    expect(repository.listByWorkItem("item-a").map((run) => run.id)).toEqual([
      "new",
      "middle",
      "old",
    ]);
  });

  test("puts the larger attempt first when the start time is the same", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("first", { attempt: 1 }));
    repository.add(newRun("second", { attempt: 2 }));

    expect(repository.listByWorkItem("item-a").map((run) => run.id)).toEqual([
      "second",
      "first",
    ]);
  });

  test("counts the runs of a work item", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.add(newRun("run-2", { attempt: 2 }));
    repository.add(newRun("run-3", { workItemId: "item-b" }));

    expect(repository.countByWorkItem("item-a")).toBe(2);
  });

  test.each<[string, Partial<NewRun>, boolean]>([
    ["the same repository and branch", {}, true],
    ["another branch", { branch: "feature/afk-2" }, false],
    ["another repository", { repository: "acme/api" }, false],
  ])(
    "tells whether another run uses the branch (%s)",
    (_case, other, expected) => {
      addWorkItem("item-a");
      const repository = createSqliteRunRepository(db);
      repository.add(newRun("run-1"));
      repository.add(newRun("run-2", { attempt: 2, ...other }));

      expect(
        repository.hasOtherOnBranch("run-1", "acme/web", "feature/afk-1"),
      ).toBe(expected);
    },
  );

  test("does not count the run itself as another run on the branch", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    expect(
      repository.hasOtherOnBranch("run-1", "acme/web", "feature/afk-1"),
    ).toBe(false);
  });

  test("lists the run with the largest attempt of each work item", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("a-1", { attempt: 1 }));
    repository.add(newRun("a-2", { attempt: 2 }));
    repository.add(newRun("b-1", { workItemId: "item-b" }));

    const latest = repository.listLatest(["item-a", "item-b"]);

    expect(
      [...latest].map(([workItemId, run]) => [workItemId, run.id]),
    ).toEqual([
      ["item-a", "a-2"],
      ["item-b", "b-1"],
    ]);
  });

  test("leaves out a work item without a run when listing the latest runs", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("a-1"));

    expect(repository.listLatest(["item-a", "item-b"]).has("item-b")).toBe(
      false,
    );
  });

  test("leaves out a work item that was not asked for when listing the latest runs", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("a-1"));
    repository.add(newRun("b-1", { workItemId: "item-b" }));

    expect([...repository.listLatest(["item-a"]).keys()]).toEqual(["item-a"]);
  });

  test("returns an empty map when no run exists", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);

    expect(repository.listLatest(["item-a"]).size).toBe(0);
  });

  test("returns an empty map when no work item is asked for", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("a-1"));

    expect(repository.listLatest([]).size).toBe(0);
  });

  test("changes only the columns that are given", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", {
      phase: "verifying",
      fixCount: 2,
      costUsd: 1.25,
      finishedAt: FINISHED_AT,
    });

    expect(repository.findById("run-1")).toEqual({
      ...newRun("run-1"),
      startSha: null,
      phase: "verifying",
      fixCount: 2,
      result: "running",
      failureKind: null,
      failureDetail: null,
      failedCheck: null,
      finishedAt: FINISHED_AT,
      activeMs: 0,
      costUsd: 1.25,
      sessionId: null,
      prNumber: null,
      prUrl: null,
      extensions: null,
      pauseReason: null,
      pausedAt: null,
      resumeAt: null,
      resumeRequestedAt: null,
      pausedMs: 0,
      defaultBranch: null,
      heldSha: null,
      heldAt: null,
      pushAllowedSha: null,
      pushAllowedAt: null,
      closeReason: null,
      humanCommitCount: null,
      setupDraft: null,
      setupVersion: 0,
      setupApproval: null,
      setupNotice: null,
      setupVerification: null,
    });
  });

  test("writes the failure and the extensions as given", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", {
      result: "failed",
      failureKind: "checks_failed",
      failureDetail: "bun test failed",
      extensions: '{"a":1}',
    });

    expect(repository.findById("run-1")).toMatchObject({
      result: "failed",
      failureKind: "checks_failed",
      failureDetail: "bun test failed",
      extensions: '{"a":1}',
    });
  });

  test("writes the name of the failed check and clears it again", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { failedCheck: "lint" });

    repository.update("run-1", { failedCheck: null });

    expect(repository.findById("run-1")?.failedCheck).toBeNull();
  });

  test("reads back the name of the failed check", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { failedCheck: "lint" });

    expect(repository.findById("run-1")?.failedCheck).toBe("lint");
  });

  test("reads back the record of a held push", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    const hold = {
      heldSha: "a".repeat(40),
      heldAt: STARTED_AT,
      pushAllowedSha: "a".repeat(40),
      pushAllowedAt: FINISHED_AT,
    };

    repository.update("run-1", hold);

    const run = repository.findById("run-1");
    expect({
      heldSha: run?.heldSha,
      heldAt: run?.heldAt,
      pushAllowedSha: run?.pushAllowedSha,
      pushAllowedAt: run?.pushAllowedAt,
    }).toEqual(hold);
  });

  test("reads back the close reason and the human commit count", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { closeReason: "too_big", humanCommitCount: 2 });

    const run = repository.findById("run-1");
    expect({
      closeReason: run?.closeReason,
      humanCommitCount: run?.humanCommitCount,
    }).toEqual({ closeReason: "too_big", humanCommitCount: 2 });
  });

  test("reports that an update changed a run", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    expect(repository.update("run-1", { phase: "verifying" })).toBe(true);
  });

  test("reports that an update found no run with the ID", () => {
    const repository = createSqliteRunRepository(db);

    expect(repository.update("missing", { phase: "verifying" })).toBe(false);
  });

  test.each([
    ["an existing run", "run-1", true],
    ["a missing run", "missing", false],
  ])(
    "reports whether a run exists for an update with no columns (%s)",
    (_case, id, exists) => {
      addWorkItem("item-a");
      const repository = createSqliteRunRepository(db);
      repository.add(newRun("run-1"));

      expect(repository.update(id, {})).toBe(exists);
    },
  );

  test("changes nothing for an update with no columns", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", {});

    expect(repository.findById("run-1")?.phase).toBe("preparing");
  });

  test("lists the runs in review from the newest start, breaking a tie by the ID", () => {
    addWorkItem("item-a", "in_review");
    addWorkItem("item-b", "in_review");
    addWorkItem("item-c", "in_review");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-b", "item-b");
    addSucceededRun("run-a", "item-a");
    repository.add(
      newRun("run-c", { workItemId: "item-c", startedAt: FINISHED_AT }),
    );
    repository.update("run-c", {
      result: "succeeded",
      prNumber: 9,
      prUrl: "https://github.com/acme/web/pull/9",
    });

    expect(repository.listInReview().map((run) => run.id)).toEqual([
      "run-c",
      "run-a",
      "run-b",
    ]);
  });

  test("lists the succeeded runs that have a pull request and a work item in review", () => {
    addWorkItem("item-a", "in_review");
    addWorkItem("item-b", "in_review");
    addWorkItem("item-c", "done");
    addWorkItem("item-d", "in_review");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("in-review", "item-a");
    // 成功だが PR がない。
    repository.add(newRun("no-pr", { workItemId: "item-b" }));
    repository.update("no-pr", { result: "succeeded" });
    // 作業項目が確認待ちでない。
    addSucceededRun("done", "item-c");
    // PR があっても失敗した実行。
    repository.add(newRun("failed", { workItemId: "item-d" }));
    repository.update("failed", {
      result: "failed",
      prNumber: 8,
      prUrl: "https://github.com/acme/web/pull/8",
    });

    expect(repository.listInReview().map((run) => run.id)).toEqual([
      "in-review",
    ]);
  });

  test.each([
    ["phase", "phase", "unknown"],
    ["result", "result", "unknown"],
    ["failure_kind", "failureKind", "unknown"],
    ["close_reason", "closeReason", "unknown"],
    ["setup_draft", "setupDraft", "not json"],
    ["setup_draft", "setupDraft", '{"setup":1}'],
    ["setup_approval", "setupApproval", '{"version":1}'],
    ["setup_notice", "setupNotice", '{"kind":"unexpected"}'],
    ["setup_verification", "setupVerification", "[]"],
  ])("throws for a row with an invalid %s", (column, field, value) => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    db.run(sql`UPDATE runs SET ${sql.identifier(column)} = ${value}`);

    expect(() => repository.findById("run-1")).toThrow(
      `Invalid run row run-1: ${field} invalid_value`,
    );
  });
});

describe("the setup columns of a run", () => {
  const DRAFT: ConfigDraft = {
    setup: [{ run: "bun install", source: null, reason: "lockfile" }],
    checks: [
      {
        name: "test",
        run: "bun test",
        source: { path: "package.json", key: "scripts.test" },
        reason: "tests",
      },
    ],
    prTemplate: null,
    protectedPaths: ["db/**"],
    excluded: [
      { by: "agent", run: "bun deploy", reason: "needs a token" },
      { by: "factory", rule: "no_op", run: "true", reason: "r" },
    ],
    removedChecks: [],
    reviewPoints: ["Is bun the package manager?"],
    claudeMd: "# web\n",
  };
  const APPROVAL: SetupApproval = {
    version: 2,
    config: {
      setup: ["bun install --frozen-lockfile"],
      checks: [{ name: "test", run: "bun test" }],
      prTemplate: null,
      protectedPaths: [],
    },
    claudeMd: true,
  };
  const NOTICE: SetupNotice = {
    kind: "check_failed",
    phase: "checks",
    name: "test",
    run: "bun test",
    outputTail: "1 fail",
  };
  const VERIFICATION: VerificationRecord = {
    commands: [{ phase: "setup", name: null, run: "bun install", ok: true }],
    claudeMd: { kind: "added" },
  };

  function addRun() {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    return repository;
  }

  test("starts with no draft, version 0 and nothing else", () => {
    const run = addRun().findById("run-1");

    expect({
      draft: run?.setupDraft,
      version: run?.setupVersion,
      approval: run?.setupApproval,
      notice: run?.setupNotice,
      verification: run?.setupVerification,
    }).toEqual({
      draft: null,
      version: 0,
      approval: null,
      notice: null,
      verification: null,
    });
  });

  test("reads back what an update wrote", () => {
    const repository = addRun();

    repository.update("run-1", {
      setupDraft: DRAFT,
      setupVersion: 2,
      setupApproval: APPROVAL,
      setupNotice: NOTICE,
      setupVerification: VERIFICATION,
    });

    const run = repository.findById("run-1");
    expect({
      draft: run?.setupDraft,
      version: run?.setupVersion,
      approval: run?.setupApproval,
      notice: run?.setupNotice,
      verification: run?.setupVerification,
    }).toEqual({
      draft: DRAFT,
      version: 2,
      approval: APPROVAL,
      notice: NOTICE,
      verification: VERIFICATION,
    });
  });

  test("clears a column that an update sets to null", () => {
    const repository = addRun();
    repository.update("run-1", {
      setupApproval: APPROVAL,
      setupNotice: NOTICE,
    });

    repository.update("run-1", { setupApproval: null, setupNotice: null });

    const run = repository.findById("run-1");
    expect([run?.setupApproval, run?.setupNotice]).toEqual([null, null]);
  });

  test("leaves the columns that an update does not mention", () => {
    const repository = addRun();
    repository.update("run-1", { setupDraft: DRAFT, setupApproval: APPROVAL });

    repository.update("run-1", { phase: "verifying" });

    const run = repository.findById("run-1");
    expect([run?.setupDraft, run?.setupApproval]).toEqual([DRAFT, APPROVAL]);
  });

  test("stores a JSON string in the column", () => {
    const repository = addRun();

    repository.update("run-1", { setupNotice: NOTICE });

    // `db.get` は行を配列で返すので、オブジェクトで読める `db.all` を使う。
    const [row] = db.all<{ setup_notice: string }>(
      sql`SELECT setup_notice FROM runs`,
    );
    expect(JSON.parse(row?.setup_notice ?? "null")).toEqual(NOTICE);
  });

  test("reads a draft that an older program wrote without the fields it added", () => {
    const repository = addRun();
    const { reviewPoints: _reviewPoints, claudeMd: _claudeMd, ...old } = DRAFT;
    const written = {
      ...old,
      excluded: [{ by: "factory", run: "a|b", reason: "r" }],
    };
    db.run(sql`UPDATE runs SET setup_draft = ${JSON.stringify(written)}`);

    expect(repository.findById("run-1")?.setupDraft).toMatchObject({
      reviewPoints: [],
      claudeMd: null,
      excluded: [{ by: "factory", rule: "shell_symbols" }],
    });
  });
});

describe("listRecentlyFinished", () => {
  // 終わった時刻を付けて、失敗で終えた実行を足す。
  function addFinishedRun(id: string, finishedAt: Date | null) {
    const repository = createSqliteRunRepository(db);
    repository.add(newRun(id));
    repository.update(id, { result: "failed", finishedAt });
  }

  test("lists the runs from the newest finish", () => {
    addWorkItem("item-a");
    addFinishedRun("old", new Date(1000));
    addFinishedRun("new", new Date(3000));
    addFinishedRun("middle", new Date(2000));
    const repository = createSqliteRunRepository(db);

    expect(repository.listRecentlyFinished(3).map((run) => run.id)).toEqual([
      "new",
      "middle",
      "old",
    ]);
  });

  test("returns only as many runs as asked for", () => {
    addWorkItem("item-a");
    addFinishedRun("old", new Date(1000));
    addFinishedRun("new", new Date(3000));
    addFinishedRun("middle", new Date(2000));
    const repository = createSqliteRunRepository(db);

    expect(repository.listRecentlyFinished(2).map((run) => run.id)).toEqual([
      "new",
      "middle",
    ]);
  });

  test("breaks a tie of the finish time by the larger ID", () => {
    addWorkItem("item-a");
    addFinishedRun("run-a", new Date(1000));
    addFinishedRun("run-b", new Date(1000));
    const repository = createSqliteRunRepository(db);

    expect(repository.listRecentlyFinished(2).map((run) => run.id)).toEqual([
      "run-b",
      "run-a",
    ]);
  });

  test("leaves out the runs that have not finished", () => {
    addWorkItem("item-a");
    addFinishedRun("done", new Date(1000));
    addFinishedRun("paused", null);
    const repository = createSqliteRunRepository(db);

    expect(repository.listRecentlyFinished(2).map((run) => run.id)).toEqual([
      "done",
    ]);
  });

  test("returns no run when none has finished", () => {
    const repository = createSqliteRunRepository(db);

    expect(repository.listRecentlyFinished(2)).toEqual([]);
  });
});

describe("pause", () => {
  const PAUSED_AT = new Date("2026-12-04T09:00:00.000Z");

  test("starts without a pause", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    expect(repository.findById("run-1")).toMatchObject({
      pauseReason: null,
      pausedAt: null,
      resumeAt: null,
      resumeRequestedAt: null,
      pausedMs: 0,
    });
  });

  test("reads back the pause", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    const pause = {
      result: "paused",
      pauseReason: "usage_limit",
      pausedAt: PAUSED_AT,
      resumeAt: new Date("2026-12-04T10:00:00.000Z"),
      resumeRequestedAt: new Date("2026-12-04T09:30:00.000Z"),
      pausedMs: 60_000,
    } as const;

    repository.update("run-1", pause);

    expect(repository.findById("run-1")).toMatchObject(pause);
  });

  test("reads back the default branch", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { defaultBranch: "main" });

    expect(repository.findById("run-1")?.defaultBranch).toBe("main");
  });

  test("lists the paused runs oldest first", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-b", { startedAt: new Date(2), attempt: 2 }));
    repository.add(newRun("run-a", { startedAt: new Date(1) }));
    repository.add(newRun("run-c", { attempt: 3 }));
    repository.update("run-a", { result: "paused" });
    repository.update("run-b", { result: "paused" });

    expect(repository.listPaused().map((run) => run.id)).toEqual([
      "run-a",
      "run-b",
    ]);
  });

  test("refuses an unknown pause reason", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    db.run(sql`UPDATE runs SET pause_reason = 'nope' WHERE id = 'run-1'`);

    expect(() => repository.findById("run-1")).toThrow(
      "Invalid run row run-1: pauseReason invalid_value",
    );
  });
});

describe("closedPullRequestRunIds", () => {
  const CHANGED_AT = new Date("2026-12-02T09:00:00.000Z");

  // 確認待ちの作業項目の実行を、PR の結果で終わらせる。
  function finishInReview(
    workItemId: string,
    runId: string,
    reason: "pr_merged" | "pr_closed",
  ) {
    addWorkItem(workItemId, "in_review");
    addSucceededRun(runId, workItemId);
    createSqliteWorkItemRepository(db).finish(
      workItemId,
      "in_review",
      reason === "pr_merged" ? "done" : "canceled",
      { at: CHANGED_AT, actor: "factory", reason, runId },
    );
  }

  test("returns the runs whose pull request was closed", () => {
    finishInReview("item-a", "run-1", "pr_closed");

    expect(
      createSqliteRunRepository(db).closedPullRequestRunIds("item-a"),
    ).toEqual(new Set(["run-1"]));
  });

  test("leaves out a run whose pull request was merged", () => {
    finishInReview("item-a", "run-1", "pr_merged");

    expect(
      createSqliteRunRepository(db).closedPullRequestRunIds("item-a").size,
    ).toBe(0);
  });

  test("leaves out the runs of another work item", () => {
    finishInReview("item-b", "run-2", "pr_closed");

    expect(
      createSqliteRunRepository(db).closedPullRequestRunIds("item-a").size,
    ).toBe(0);
  });
});
