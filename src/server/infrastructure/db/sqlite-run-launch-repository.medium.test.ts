import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { RunLaunch } from "@/server/domain/run-launch";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runLaunches } from "@/server/infrastructure/db/schema";
import { createSqliteRunLaunchRepository } from "@/server/infrastructure/db/sqlite-run-launch-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const TOTAL = {
  model: "claude-opus-5-6",
  effort: "high",
  requests: 2,
  failures: 1,
  costMicros: null,
};

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");

// 起動のセッションと道具の組。読み戻す起動の記録には、含まれない。
const SESSION = { sessionId: "session-1", toolSet: "work" } as const;

function launch(overrides: Partial<RunLaunch> = {}): RunLaunch {
  return {
    runId: "run-1",
    label: "implementing",
    claudeCodeVersion: "2.1.348",
    initializedAt: new Date("2026-12-01T01:00:00.000Z"),
    telemetryKey: "launch-a",
    requestedModel: null,
    requestedEffort: null,
    model: null,
    usedModels: null,
    callTotals: null,
    ...overrides,
  };
}

let db: AppDatabase;

// 実行の起動の記録を、作業項目ごとの読み出しから取り出す。run-1 と run-2 は、item-1 の実行である。
function launchesOf(
  repository: ReturnType<typeof createSqliteRunLaunchRepository>,
  runId: string,
): readonly RunLaunch[] {
  return repository.listByWorkItem("item-1").get(runId) ?? [];
}

beforeEach(() => {
  db = openTestDatabase();
  const items = createSqliteWorkItemRepository(db);
  for (const id of ["item-1", "item-2"]) {
    items.add({
      id,
      source: "ui",
      title: "Title",
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
      status: "todo",
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
  }
  const runs = createSqliteRunRepository(db);
  for (const [id, workItemId] of [
    ["run-1", "item-1"],
    ["run-2", "item-1"],
    ["run-3", "item-2"],
  ] as const) {
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id,
      workItemId,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: CREATED_AT,
    });
  }
});

afterEach(() => {
  db.$client.close();
});

describe("createSqliteRunLaunchRepository", () => {
  test("reads back an added launch", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch(), SESSION);

    expect(launchesOf(repository, "run-1")).toEqual([launch()]);
  });

  test("reads back a launch that reported no version", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch({ claudeCodeVersion: null }), SESSION);

    expect(launchesOf(repository, "run-1")).toEqual([
      launch({ claudeCodeVersion: null }),
    ]);
  });

  test("reads back a launch that had no key for the model calls", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch({ telemetryKey: null }), SESSION);

    expect(launchesOf(repository, "run-1")).toEqual([
      launch({ telemetryKey: null }),
    ]);
  });

  test("reads back the launches in the order they were added", () => {
    const repository = createSqliteRunLaunchRepository(db);
    // 時刻が前後していても、足した順に返す。
    const later = launch({
      label: "fixing",
      initializedAt: new Date("2026-12-01T00:30:00.000Z"),
    });
    repository.add(launch(), SESSION);
    repository.add(later, SESSION);

    expect(launchesOf(repository, "run-1")).toEqual([launch(), later]);
  });

  test("keeps the launches of other runs apart", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch({ runId: "run-2" }), SESSION);

    expect(launchesOf(repository, "run-1")).toEqual([]);
  });

  test("returns nothing for a run without launches", () => {
    expect(launchesOf(createSqliteRunLaunchRepository(db), "run-1")).toEqual(
      [],
    );
  });

  test("refuses a launch of a run that does not exist", () => {
    expect(() =>
      createSqliteRunLaunchRepository(db).add(
        launch({ runId: "run-missing" }),
        SESSION,
      ),
    ).toThrow();
  });
});

describe("findLastOfSession", () => {
  test("returns the tools and the model of the last launch of the session", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch(), SESSION);
    repository.add(launch({ requestedModel: "opus" }), {
      ...SESSION,
      toolSet: "read",
    });

    expect(repository.findLastOfSession("run-1", "session-1")).toEqual({
      toolSet: "read",
      requestedModel: "opus",
    });
  });

  test("reads back the tools that a read shares with the work", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch(), { ...SESSION, toolSet: "shared" });

    expect(repository.findLastOfSession("run-1", "session-1")?.toolSet).toBe(
      "shared",
    );
  });

  test("does not look at the launches of other sessions and other runs", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch(), { ...SESSION, sessionId: "session-2" });
    repository.add(launch({ runId: "run-2" }), SESSION);

    expect(repository.findLastOfSession("run-1", "session-1")).toBeUndefined();
  });

  test("returns nothing for a row whose tools are unknown", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch(), SESSION);
    db.update(runLaunches).set({ toolSet: null }).run();

    expect(repository.findLastOfSession("run-1", "session-1")).toBeUndefined();
  });
});

describe("listByWorkItem", () => {
  test("groups the launches by run, in the order they were added", () => {
    const repository = createSqliteRunLaunchRepository(db);
    const second = launch({ runId: "run-2", claudeCodeVersion: "2.1.349" });
    repository.add(launch(), SESSION);
    repository.add(second, SESSION);
    repository.add(launch({ label: "fixing" }), SESSION);

    expect(repository.listByWorkItem("item-1")).toEqual(
      new Map([
        ["run-1", [launch(), launch({ label: "fixing" })]],
        ["run-2", [second]],
      ]),
    );
  });

  test("returns the ids that tell the rows apart when a launch is added", () => {
    const repository = createSqliteRunLaunchRepository(db);

    const ids = [
      repository.add(launch(), SESSION),
      repository.add(launch(), SESSION),
    ];

    expect(new Set(ids).size).toBe(2);
  });

  test("reads back the model that was asked for and the one that init reported", () => {
    const repository = createSqliteRunLaunchRepository(db);
    const added = launch({
      requestedModel: "haiku",
      requestedEffort: "low",
      model: "claude-haiku-5-5",
    });
    repository.add(added, SESSION);

    expect(launchesOf(repository, "run-1")).toEqual([added]);
  });

  test("reads back the models of a row that was added with them", () => {
    const repository = createSqliteRunLaunchRepository(db);
    const added = launch({ usedModels: ["claude-haiku-5-5"] });
    repository.add(added, SESSION);

    expect(launchesOf(repository, "run-1")).toEqual([added]);
  });

  test("writes the models that were called into the row that was added", () => {
    const repository = createSqliteRunLaunchRepository(db);
    const id = repository.add(launch(), SESSION);
    repository.recordUsedModels(id, ["claude-sonnet-5-5", "claude-haiku-5-5"]);

    expect(launchesOf(repository, "run-1")[0]?.usedModels).toEqual([
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    ]);
  });

  test("writes the models into that row only", () => {
    const repository = createSqliteRunLaunchRepository(db);
    const id = repository.add(launch(), SESSION);
    repository.add(launch(), SESSION);
    repository.recordUsedModels(id, ["claude-haiku-5-5"]);

    expect(
      launchesOf(repository, "run-1").map((row) => row.usedModels),
    ).toEqual([["claude-haiku-5-5"], null]);
  });

  test("reads the models as unknown when the stored text is not a list of names", () => {
    db.insert(runLaunches)
      .values({
        runId: "run-1",
        label: "implementing",
        claudeCodeVersion: null,
        initializedAt: CREATED_AT,
        telemetryKey: null,
        usedModels: '{"not":"a list"}',
      })
      .run();

    expect(
      launchesOf(createSqliteRunLaunchRepository(db), "run-1")[0]?.usedModels,
    ).toBeNull();
  });

  test("reads the models as unknown when the stored text is not JSON", () => {
    db.insert(runLaunches)
      .values({
        runId: "run-1",
        label: "implementing",
        claudeCodeVersion: null,
        initializedAt: CREATED_AT,
        telemetryKey: null,
        usedModels: "claude-haiku-5-5",
      })
      .run();

    expect(
      launchesOf(createSqliteRunLaunchRepository(db), "run-1")[0]?.usedModels,
    ).toBeNull();
  });

  test("leaves out the runs of other work items", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch({ runId: "run-3" }), SESSION);

    expect(repository.listByWorkItem("item-1")).toEqual(new Map());
  });

  test("fails to read a label it does not know", () => {
    db.insert(runLaunches)
      .values({
        runId: "run-1",
        label: "unknown",
        claudeCodeVersion: null,
        initializedAt: CREATED_AT,
        telemetryKey: null,
      })
      .run();

    expect(() =>
      createSqliteRunLaunchRepository(db).listByWorkItem("item-1"),
    ).toThrow("unknown label of an agent launch: unknown");
  });
});

describe("recordCallTotals", () => {
  test("writes the totals into the row that was added", () => {
    const repository = createSqliteRunLaunchRepository(db);
    const id = repository.add(launch(), SESSION);
    repository.add(launch(), SESSION);
    repository.recordCallTotals(id, [TOTAL]);

    expect(
      launchesOf(repository, "run-1").map((row) => row.callTotals),
    ).toEqual([[TOTAL], null]);
  });

  test("tells a launch without records from one that is not totaled", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.recordCallTotals(repository.add(launch(), SESSION), []);

    expect(launchesOf(repository, "run-1")[0]?.callTotals).toEqual([]);
  });

  test("does not rewrite the totals of a row that has them", () => {
    const repository = createSqliteRunLaunchRepository(db);
    const id = repository.add(launch({ callTotals: [TOTAL] }), SESSION);
    repository.recordCallTotals(id, []);

    expect(launchesOf(repository, "run-1")[0]?.callTotals).toEqual([TOTAL]);
  });

  test.each([
    ["not JSON", "claude-opus-5-6"],
    ["not a list", '{"model":null}'],
    ["a list of something else", '[{"model":"claude-opus-5-6"}]'],
    [
      "a list with a negative cost",
      '[{"model":null,"effort":null,"requests":1,"failures":0,"costMicros":-1}]',
    ],
  ])(
    "reads the totals as unknown when the stored text is %s",
    (_case, text) => {
      const repository = createSqliteRunLaunchRepository(db);
      repository.add(launch(), SESSION);
      db.update(runLaunches).set({ callTotals: text }).run();

      expect(launchesOf(repository, "run-1")).toEqual([launch()]);
    },
  );
});

describe("listRecentTotalsWithoutEffort", () => {
  // 起動ごとに違う集計を足し、どの起動が読まれたかを、依頼の数で見分ける。
  function totals(requests: number) {
    return [{ ...TOTAL, requests }];
  }

  test("returns the totals of all runs, the newest launch first, up to the limit", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch({ callTotals: totals(1) }), SESSION);
    repository.add(launch({ callTotals: totals(2), runId: "run-3" }), SESSION);
    repository.add(launch({ callTotals: totals(3) }), SESSION);

    expect(repository.listRecentTotalsWithoutEffort(2)).toEqual([
      totals(3),
      totals(2),
    ]);
  });

  test("leaves out the launches that asked for an effort or are not totaled, without counting them", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch({ callTotals: totals(1) }), SESSION);
    repository.add(
      launch({ callTotals: totals(2), requestedEffort: "high" }),
      SESSION,
    );
    repository.add(launch(), SESSION);

    expect(repository.listRecentTotalsWithoutEffort(1)).toEqual([totals(1)]);
  });

  test("leaves out the launches whose stored totals cannot be read", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch({ callTotals: totals(1) }), SESSION);
    db.update(runLaunches).set({ callTotals: "not JSON" }).run();

    expect(repository.listRecentTotalsWithoutEffort(1)).toEqual([]);
  });
});

describe("the launches without call totals", () => {
  function addAll() {
    const repository = createSqliteRunLaunchRepository(db);
    const ids = [
      launch({ telemetryKey: "launch-a" }),
      launch({ telemetryKey: "launch-b", callTotals: [] }),
      launch({ telemetryKey: null }),
      launch({ telemetryKey: "launch-c", runId: "run-3" }),
      launch({ telemetryKey: "launch-d" }),
    ].map((one) => repository.add(one, SESSION));
    return { repository, ids };
  }

  test("lists those of one run that have a key, in the order they ran", () => {
    const { repository, ids } = addAll();

    expect(repository.listUntotaledOfRun("run-1")).toEqual([
      { id: ids[0] ?? 0, runId: "run-1", telemetryKey: "launch-a" },
      { id: ids[4] ?? 0, runId: "run-1", telemetryKey: "launch-d" },
    ]);
  });

  test("lists those of all runs up to the limit", () => {
    const { repository } = addAll();

    expect(
      repository
        .listUntotaled({ afterId: 0, limit: 2 })
        .map((row) => row.telemetryKey),
    ).toEqual(["launch-a", "launch-c"]);
  });

  test("goes on after the launch that was seen last", () => {
    const { repository, ids } = addAll();

    expect(
      repository
        .listUntotaled({ afterId: ids[3] ?? 0, limit: 2 })
        .map((row) => row.telemetryKey),
    ).toEqual(["launch-d"]);
  });
});
