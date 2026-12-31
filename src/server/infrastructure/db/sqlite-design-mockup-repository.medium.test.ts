import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { NewRunDesign } from "@/server/domain/design";
import type { MockupResult } from "@/server/domain/design-mockup";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  runDesignMockups,
  runDesigns,
} from "@/server/infrastructure/db/schema";
import { createSqliteDesignMockupRepository } from "@/server/infrastructure/db/sqlite-design-mockup-repository";
import {
  createSqliteRunDesignRepository,
  digestOfDesign,
} from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-25T00:00:00.000Z");

const BASE = { runId: "run-1", costUsd: 0.4, activeMs: 2000, createdAt: AT };

const DRAWN: MockupResult = {
  outcome: "drawn",
  reason: null,
  html: "<p>Before and after</p>",
  assumptions: ["The box is on the left."],
  openPoints: ["Should the count show?"],
};

const DESIGN: NewRunDesign = {
  runId: "run-1",
  summary: "Add a search box",
  approach: "Filter the list.",
  files: ["src/list.ts"],
  openQuestions: ["Should the search ignore case?"],
  costUsd: 2,
  activeMs: 5000,
  createdAt: AT,
};

const UNREADABLE = { outcome: "failed", reason: "unreadable_record" } as const;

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
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-1",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: AT,
  });
});

afterEach(() => {
  db.$client.close();
});

const mockups = () => createSqliteDesignMockupRepository(db);
const designs = () => createSqliteRunDesignRepository(db);

// 保存した行を、読めない形に書き換える。
const corrupt = (values: Partial<typeof runDesignMockups.$inferInsert>) => {
  db.update(runDesignMockups)
    .set(values)
    .where(eq(runDesignMockups.runId, "run-1"))
    .run();
};

describe("createSqliteDesignMockupRepository", () => {
  test("finds nothing for a run without a record", () => {
    expect(mockups().findByRun("run-1")).toBeUndefined();
  });

  test.each<[string, MockupResult]>([
    ["a mockup", DRAWN],
    [
      "a change without a screen",
      { outcome: "not_needed", reason: "Only the wording changes." },
    ],
    ["a failure", { outcome: "failed", reason: "budget_cap" }],
    ["a skip", { outcome: "skipped", reason: "time_short" }],
  ])("reads back %s", (_name, result) => {
    mockups().record({ ...BASE, ...result });

    expect(mockups().findByRun("run-1")).toEqual({ ...BASE, ...result });
  });

  test("refuses a second record of the run, naming the run", () => {
    mockups().record({ ...BASE, ...DRAWN });

    expect(() => mockups().record({ ...BASE, ...DRAWN })).toThrow(
      "The run run-1 already has a mockup",
    );
  });

  test("refuses a mockup for a design that a person approved", () => {
    designs().record(DESIGN);
    db.update(runDesigns).set({ approvedAt: AT, approvedDigest: "d" }).run();

    expect(() => mockups().record({ ...BASE, ...DRAWN })).toThrow(
      "The design of the run run-1 is already approved",
    );
  });

  test.each<[string, Partial<typeof runDesignMockups.$inferInsert>]>([
    ["an unknown outcome", { outcome: "won" }],
    ["an unknown reason of a failure", { outcome: "failed", reason: "x" }],
    ["an unknown reason of a skip", { outcome: "skipped", reason: "x" }],
    ["no reason beside an outcome that has one", { outcome: "not_needed" }],
    ["open points in another shape", { openPoints: "[1]" }],
    ["open points that are not JSON", { openPoints: "[" }],
    ["no open points", { openPoints: null }],
    ["assumptions in another shape", { assumptions: "[1]" }],
    ["other assumptions than the digest", { assumptions: '["Another."]' }],
    ["no digest", { digest: null }],
    ["no HTML", { html: null }],
    ["another HTML than the digest", { html: "<p>Changed</p>" }],
  ])("reads a row with %s as a failure that says so", (_name, values) => {
    mockups().record({ ...BASE, ...DRAWN });
    corrupt(values);

    expect(mockups().findByRun("run-1")).toEqual({ ...BASE, ...UNREADABLE });
  });

  // 欄を足す前の行は、列が NULL で、指紋は、欄のない文から取ってある。
  test("reads a row from before the assumptions as a mockup without any", () => {
    const old = { ...BASE, ...DRAWN, assumptions: [] };
    mockups().record(old);
    corrupt({ assumptions: null });

    expect(mockups().findByRun("run-1")).toEqual(old);
  });
});

// 設計の読み出しは、見本の結果と決まっていない点と指紋を、設計に合わせて返す。
describe("the design of a run with a mockup", () => {
  test("carries the outcome, without the HTML", () => {
    designs().record(DESIGN);
    mockups().record({ ...BASE, ...DRAWN });

    expect(designs().findByRun("run-1")?.mockup).toEqual({
      outcome: "drawn",
      reason: null,
      assumptions: ["The box is on the left."],
    });
  });

  test("lists the open points of the mockup after its own", () => {
    designs().record(DESIGN);
    mockups().record({ ...BASE, ...DRAWN });

    expect(designs().findByRun("run-1")?.openQuestions).toEqual([
      "Should the search ignore case?",
      "Should the count show?",
    ]);
  });

  test("has another digest than the design alone", () => {
    designs().record(DESIGN);
    mockups().record({ ...BASE, ...DRAWN });

    expect(designs().findByRun("run-1")?.digest).not.toBe(
      digestOfDesign(DESIGN),
    );
  });

  test("has another digest for another mockup", () => {
    designs().record(DESIGN);
    mockups().record({ ...BASE, ...DRAWN });
    const before = designs().findByRun("run-1")?.digest;
    db.delete(runDesignMockups).run();
    mockups().record({ ...BASE, ...DRAWN, html: "<p>Another</p>" });

    expect(designs().findByRun("run-1")?.digest).not.toBe(before);
  });

  test("keeps the digest of the design when no mockup was drawn", () => {
    designs().record(DESIGN);
    mockups().record({ ...BASE, outcome: "failed", reason: "budget_cap" });

    expect(designs().findByRun("run-1")?.digest).toBe(digestOfDesign(DESIGN));
  });

  test("is the same when it is read as the latest of the flow and in the list", () => {
    designs().record(DESIGN);
    mockups().record({ ...BASE, ...DRAWN });
    const found = designs().findByRun("run-1");

    expect([
      designs().findLatestOfFlow("run-1")?.digest,
      designs().listByWorkItem("item-1").get("run-1")?.digest,
    ]).toEqual([found?.digest, found?.digest]);
  });
});
