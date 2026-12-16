import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { RunLaunch } from "@/server/domain/run-launch";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { runLaunches } from "@/server/infrastructure/db/schema";
import { createSqliteRunLaunchRepository } from "@/server/infrastructure/db/sqlite-run-launch-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");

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
  db = openDatabase(":memory:");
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
    repository.add(launch());

    expect(launchesOf(repository, "run-1")).toEqual([launch()]);
  });

  test("reads back a launch that reported no version", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch({ claudeCodeVersion: null }));

    expect(launchesOf(repository, "run-1")).toEqual([
      launch({ claudeCodeVersion: null }),
    ]);
  });

  test("reads back a launch that had no key for the model calls", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch({ telemetryKey: null }));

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
    repository.add(launch());
    repository.add(later);

    expect(launchesOf(repository, "run-1")).toEqual([launch(), later]);
  });

  test("keeps the launches of other runs apart", () => {
    const repository = createSqliteRunLaunchRepository(db);
    repository.add(launch({ runId: "run-2" }));

    expect(launchesOf(repository, "run-1")).toEqual([]);
  });

  test("returns nothing for a run without launches", () => {
    expect(launchesOf(createSqliteRunLaunchRepository(db), "run-1")).toEqual(
      [],
    );
  });

  test("refuses a launch of a run that does not exist", () => {
    expect(() =>
      createSqliteRunLaunchRepository(db).add(launch({ runId: "run-missing" })),
    ).toThrow();
  });
});

describe("listByWorkItem", () => {
  test("groups the launches by run, in the order they were added", () => {
    const repository = createSqliteRunLaunchRepository(db);
    const second = launch({ runId: "run-2", claudeCodeVersion: "2.1.349" });
    repository.add(launch());
    repository.add(second);
    repository.add(launch({ label: "fixing" }));

    expect(repository.listByWorkItem("item-1")).toEqual(
      new Map([
        ["run-1", [launch(), launch({ label: "fixing" })]],
        ["run-2", [second]],
      ]),
    );
  });

  test("returns the ids that tell the rows apart when a launch is added", () => {
    const repository = createSqliteRunLaunchRepository(db);

    const ids = [repository.add(launch()), repository.add(launch())];

    expect(new Set(ids).size).toBe(2);
  });

  test("reads back the model that was asked for and the one that init reported", () => {
    const repository = createSqliteRunLaunchRepository(db);
    const added = launch({
      requestedModel: "haiku",
      requestedEffort: "low",
      model: "claude-haiku-5-5",
    });
    repository.add(added);

    expect(launchesOf(repository, "run-1")).toEqual([added]);
  });

  test("reads back the models of a row that was added with them", () => {
    const repository = createSqliteRunLaunchRepository(db);
    const added = launch({ usedModels: ["claude-haiku-5-5"] });
    repository.add(added);

    expect(launchesOf(repository, "run-1")).toEqual([added]);
  });

  test("writes the models that were called into the row that was added", () => {
    const repository = createSqliteRunLaunchRepository(db);
    const id = repository.add(launch());
    repository.recordUsedModels(id, ["claude-sonnet-5-5", "claude-haiku-5-5"]);

    expect(launchesOf(repository, "run-1")[0]?.usedModels).toEqual([
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    ]);
  });

  test("writes the models into that row only", () => {
    const repository = createSqliteRunLaunchRepository(db);
    const id = repository.add(launch());
    repository.add(launch());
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
    repository.add(launch({ runId: "run-3" }));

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
