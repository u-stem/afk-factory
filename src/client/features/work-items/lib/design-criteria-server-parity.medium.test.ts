import { afterEach, beforeEach, expect, test } from "bun:test";

import { criteriaOfDesign } from "@/client/features/work-items/lib/gate-review";
import { workTreeOwnerId } from "@/server/domain/run";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteRunRequirementsRepository } from "@/server/infrastructure/db/sqlite-run-requirements-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

// 画面が分ける案のサブタスクに出す条件の本文と、承認でサーバーがサブタスクの説明に書く条件の本文が、同じ要件から来ることを確かめる。

const AT = new Date("2026-12-01T00:00:00.000Z");

/** 実行の1件。`kind` は、実行を始めた訳。`criterion` は、要件を書いた実行の受け入れ条件。`startedAt` は、始めた時刻で、省くとどれも同じ。 */
type Seed = {
  readonly id: string;
  readonly kind: "start" | "design_redo" | "requirements_redo" | "continuation";
  readonly owner: string | null;
  readonly criterion?: string;
  readonly startedAt?: Date;
};

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  createSqliteWorkItemRepository(db).add({
    id: "item-1",
    source: "ui",
    title: "Title",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "todo",
    createdAt: AT,
    updatedAt: AT,
  });
});

afterEach(() => {
  db.$client.close();
});

const start = (id: string, criterion?: string): Seed => ({
  id,
  kind: "start",
  owner: null,
  ...(criterion === undefined ? {} : { criterion }),
});

test.each<[string, readonly Seed[]]>([
  ["a run that wrote its requirements", [start("run-1", "first")]],
  [
    "a redo of the design",
    [
      start("run-1", "first"),
      { id: "run-2", kind: "design_redo", owner: "run-1" },
    ],
  ],
  [
    "a redo of the design after a redo of the requirements",
    [
      start("run-1", "first"),
      {
        id: "run-2",
        kind: "requirements_redo",
        owner: "run-1",
        criterion: "second",
      },
      { id: "run-3", kind: "design_redo", owner: "run-1" },
    ],
  ],
  [
    "a continuation after a stop",
    [
      start("run-1", "first"),
      { id: "run-2", kind: "continuation", owner: "run-1" },
    ],
  ],
  [
    "a redo of the design after a redo of the requirements that started after the clock went back",
    [
      start("run-1", "first"),
      {
        id: "run-2",
        kind: "requirements_redo",
        owner: "run-1",
        criterion: "second",
        startedAt: new Date(AT.getTime() - 60_000),
      },
      { id: "run-3", kind: "design_redo", owner: "run-1" },
    ],
  ],
  [
    "a new start that has no requirements",
    [start("run-1", "first"), start("run-2")],
  ],
])("reads the same criteria as the server for %s", (_name, seeds) => {
  const runs = createSqliteRunRepository(db);
  const requirements = createSqliteRunRequirementsRepository(db);
  seeds.forEach((seed, index) => {
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: seed.id,
      workItemId: "item-1",
      attempt: index + 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: seed.startedAt ?? AT,
      ...(seed.owner === null ? {} : { continuesRunId: seed.owner }),
    });
    if (seed.criterion !== undefined) {
      requirements.record({
        runId: seed.id,
        summary: "Summary",
        acceptanceCriteria: [seed.criterion],
        constraints: [],
        outOfScope: [],
        openQuestions: [],
        costUsd: 0,
        activeMs: 0,
        createdAt: AT,
      });
    }
  });
  const kinds = new Map(seeds.map((seed) => [seed.id, seed.kind]));
  const listed = runs.listByWorkItem("item-1").map(({ id, attempt }) => {
    const own = requirements.findByRun(id);
    const kind = kinds.get(id);
    return {
      id,
      attempt,
      requirements:
        own === undefined
          ? null
          : {
              summary: own.summary,
              acceptanceCriteria: [...own.acceptanceCriteria],
              constraints: [],
              outOfScope: [],
              openQuestions: [],
              digest: own.digest,
              costUsd: own.costUsd,
              activeMs: own.activeMs,
              createdAt: AT.toISOString(),
              approvedAt: null,
              approvedEntry: null,
              redoable: false,
            },
      designRedo:
        kind === "design_redo"
          ? { note: "Smaller", entry: "screen" as const }
          : null,
      continuesInputRequest:
        kind === "continuation"
          ? { id: "stop-1", note: "Go on", entry: null }
          : null,
    };
  });
  const newest = seeds.at(-1)?.id ?? "";
  const run = runs.findById(newest);
  const ofServer =
    run === undefined
      ? undefined
      : requirements.findLatestOfFlow(workTreeOwnerId(run));

  expect(run?.id).toBe(newest);
  expect(criteriaOfDesign(listed, newest)).toEqual(
    ofServer?.acceptanceCriteria ?? [],
  );
});
