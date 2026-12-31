import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { RunOverview } from "@/server/domain/design-overview";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runDesignOverviews } from "@/server/infrastructure/db/schema";
import { createSqliteDesignOverviewRepository } from "@/server/infrastructure/db/sqlite-design-overview-repository";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const NOW = new Date("2026-12-01T00:00:00.000Z");

const DRAWN: RunOverview = {
  runId: "run-1",
  overview: {
    before: "It stops.",
    after: "It retries.",
    blocks: [
      {
        kind: "tags",
        title: "Not covered",
        items: [{ text: "Login", tone: "plain" }],
      },
    ],
    questions: [],
  },
  createdAt: NOW,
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
    createdAt: NOW,
    updatedAt: NOW,
  });
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-1",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: NOW,
  });
  createSqliteRunDesignRepository(db).record({
    runId: "run-1",
    summary: "S",
    approach: "A",
    files: [],
    openQuestions: [],
    costUsd: 1,
    activeMs: 1,
    createdAt: NOW,
  });
});

afterEach(() => {
  db.$client.close();
});

const designs = () => createSqliteRunDesignRepository(db);

describe("createSqliteDesignOverviewRepository", () => {
  test("records an overview that every reading of the design gives back", () => {
    createSqliteDesignOverviewRepository(db).record(DRAWN);

    expect([
      designs().findByRun("run-1")?.overview,
      designs().findLatestOfFlow("run-1")?.overview,
      designs().listByWorkItem("item-1").get("run-1")?.overview,
    ]).toEqual([DRAWN.overview, DRAWN.overview, DRAWN.overview]);
  });

  test("does not change the digest that a person approves", () => {
    const before = designs().findByRun("run-1")?.digest;
    createSqliteDesignOverviewRepository(db).record(DRAWN);

    expect(designs().findByRun("run-1")?.digest).toBe(before);
  });

  test("refuses a second overview of the same run", () => {
    const repository = createSqliteDesignOverviewRepository(db);
    repository.record(DRAWN);

    expect(() => {
      repository.record(DRAWN);
    }).toThrow("The run run-1 already has a design overview");
  });

  test("reads a design whose overview cannot be read as one without it", () => {
    createSqliteDesignOverviewRepository(db).record(DRAWN);
    db.update(runDesignOverviews).set({ overview: "{}" }).run();

    expect(designs().findByRun("run-1")).not.toHaveProperty("overview");
  });
});
