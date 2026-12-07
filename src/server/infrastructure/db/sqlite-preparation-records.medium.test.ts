import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { ConfigDraft } from "@/server/domain/config-draft";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { repositoryPreparations } from "@/server/infrastructure/db/schema";
import { createSqlitePreparationRecords } from "@/server/infrastructure/db/sqlite-preparation-records";

const NOW = new Date("2026-12-07T09:00:00.123Z");
const LATER = new Date("2026-12-07T09:05:00.456Z");
const WEB = { githubId: "R_1", fullName: "acme/web" };
const DRAFT: ConfigDraft = {
  setup: [
    {
      run: "bun install",
      source: { path: "package.json", key: null },
      reason: "deps",
    },
  ],
  checks: [{ name: "test", run: "bun test", source: null, reason: "tests" }],
  prTemplate: ".github/pull_request_template.md",
  protectedPaths: [".github/**"],
  excluded: [{ by: "factory", run: "a && b", reason: "both" }],
  removedChecks: ["lint"],
};

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.$client.close();
});

function records() {
  return createSqlitePreparationRecords(db);
}

function attempt(
  id: string,
  overrides: Partial<Preparation> = {},
): Preparation {
  return {
    ...newAttempt({
      id,
      repository: WEB,
      trigger: "auto",
      baseSha: null,
      now: NOW,
    }),
    ...overrides,
  };
}

// 行の列を、保存先を通さずに書き換える。壊れた値を作るために使う。
function corrupt(
  id: string,
  values: Partial<typeof repositoryPreparations.$inferInsert>,
) {
  db.update(repositoryPreparations)
    .set(values)
    .where(eq(repositoryPreparations.id, id))
    .run();
}

describe("createSqlitePreparationRecords", () => {
  test("reads back an added attempt with every value", () => {
    const full = attempt("p1", {
      state: "awaiting_approval",
      version: 1,
      draft: DRAFT,
      baseSha: "a".repeat(40),
      sessionId: "s1",
      costUsd: 0.42,
      activeMs: 1234,
      failureDetail: "detail",
      finishedAt: LATER,
    });
    records().add(full);

    expect(records().list()).toEqual([full]);
  });

  test("reads back an attempt with the failure kind", () => {
    const failed = attempt("p1", { state: "failed", failureKind: "timed_out" });
    records().add(failed);

    expect(records().list()).toEqual([failed]);
  });

  test("lists attempts by creation time, then ID", () => {
    records().add(attempt("p2", { createdAt: LATER }));
    records().add(attempt("p3"));
    records().add(attempt("p1"));

    expect(
      records()
        .list()
        .map((row) => row.id),
    ).toEqual(["p1", "p3", "p2"]);
  });

  test("updates an attempt in the expected state", () => {
    records().add(attempt("p1"));

    records().update("p1", "drafting", {
      state: "failed",
      failureKind: "timed_out",
      updatedAt: LATER,
    });

    expect(records().list()[0]?.state).toBe("failed");
  });

  test("returns true when it updated an attempt", () => {
    records().add(attempt("p1"));

    expect(
      records().update("p1", "drafting", { state: "done", updatedAt: LATER }),
    ).toBe(true);
  });

  test("writes the draft of an update as JSON", () => {
    records().add(attempt("p1"));

    records().update("p1", "drafting", { draft: DRAFT, updatedAt: LATER });

    expect(records().list()[0]?.draft).toEqual(DRAFT);
  });

  test("clears the draft when the update sets it to null", () => {
    records().add(attempt("p1", { draft: DRAFT }));

    records().update("p1", "drafting", { draft: null, updatedAt: LATER });

    expect(records().list()[0]?.draft).toBeNull();
  });

  test("keeps the draft when the update does not mention it", () => {
    records().add(attempt("p1", { draft: DRAFT }));

    records().update("p1", "drafting", { sessionId: "s", updatedAt: LATER });

    expect(records().list()[0]?.draft).toEqual(DRAFT);
  });

  test("leaves an attempt in another state unchanged", () => {
    records().add(attempt("p1", { state: "dismissed" }));

    expect(
      records().update("p1", "drafting", { state: "failed", updatedAt: LATER }),
    ).toBe(false);
  });

  test("returns false for an unknown ID", () => {
    expect(
      records().update("none", "drafting", { state: "done", updatedAt: LATER }),
    ).toBe(false);
  });

  test.each([
    ["state", { state: "verifying" }],
    ["trigger", { trigger: "robot" }],
    ["failure_kind", { failureKind: "exploded" }],
    ["draft", { draft: '{"setup":1}' }],
    ["draft", { draft: "not json" }],
  ])("throws on an invalid %s", (column, values) => {
    records().add(attempt("p1"));
    corrupt("p1", values);

    expect(() => records().list()).toThrow(
      `Invalid preparation row p1: ${column}`,
    );
  });
});
