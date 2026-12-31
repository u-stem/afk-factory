import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { NewRunDesign } from "@/server/domain/design";
import type { MockupResult } from "@/server/domain/design-mockup";
import type { MockupRevisionResult } from "@/server/domain/mockup-revision";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  runDesigns,
  runMockupRevisions,
} from "@/server/infrastructure/db/schema";
import { createSqliteDesignMockupRepository } from "@/server/infrastructure/db/sqlite-design-mockup-repository";
import { createSqliteMockupRevisionRepository } from "@/server/infrastructure/db/sqlite-mockup-revision-repository";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-25T00:00:00.000Z");
const ASKED = new Date("2026-12-25T01:00:00.000Z");
const DONE = new Date("2026-12-25T01:05:00.000Z");

const FIRST: MockupResult = {
  outcome: "drawn",
  reason: null,
  html: "<p>First</p>",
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

const drawn = (html: string, ...openPoints: string[]) =>
  ({ outcome: "drawn", reason: null, html, openPoints }) as const;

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
  for (const attempt of [1, 2]) {
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: `run-${attempt}`,
      workItemId: "item-1",
      attempt,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: AT,
    });
  }
  designs().record(DESIGN);
  mockups().record({
    runId: "run-1",
    costUsd: 0.4,
    activeMs: 2000,
    createdAt: AT,
    ...FIRST,
  });
});

afterEach(() => {
  db.$client.close();
});

const revisions = () => createSqliteMockupRevisionRepository(db);
const mockups = () => createSqliteDesignMockupRepository(db);
const designs = () => createSqliteRunDesignRepository(db);

const REQUEST = {
  runId: "run-1",
  note: "Move the box.",
  places: [3, 12],
  requestedAt: ASKED,
};

const SPENT = { costUsd: 0.3, activeMs: 1000, finishedAt: DONE };

function revise(result: MockupRevisionResult): number {
  const number = revisions().request(REQUEST);
  revisions().finish({ runId: "run-1", number, ...SPENT, ...result });
  return number;
}

const approve = () =>
  db.update(runDesigns).set({ approvedAt: AT, approvedDigest: "d" }).run();

// 保存した直しを、読めない形に書き換える。
const corrupt = (
  number: number,
  values: Partial<typeof runMockupRevisions.$inferInsert>,
) =>
  db
    .update(runMockupRevisions)
    .set(values)
    .where(eq(runMockupRevisions.number, number))
    .run();

const currentHtml = () => {
  const mockup = mockups().findByRun("run-1");
  return mockup?.outcome === "drawn" ? mockup.html : mockup?.reason;
};

describe("createSqliteMockupRevisionRepository", () => {
  test("finds nothing for a run without a revision", () => {
    expect(revisions().listByRun("run-1")).toEqual([]);
  });

  test("lists a requested revision without a result", () => {
    expect([
      revisions().request(REQUEST),
      revisions().listByRun("run-1"),
    ]).toEqual([
      1,
      [
        {
          ...REQUEST,
          number: 1,
          result: null,
          costUsd: 0,
          activeMs: 0,
          finishedAt: null,
        },
      ],
    ]);
  });

  test.each<[string, MockupRevisionResult]>([
    [
      "declined",
      { outcome: "declined", reason: "The design keeps the box there." },
    ],
    ["failed to draw", { outcome: "failed", reason: "no_mockup" }],
    ["failed to prepare", { outcome: "failed", reason: "setup_failed" }],
    ["skipped", { outcome: "skipped", reason: "budget_short" }],
  ])("reads back a revision that was %s", (_name, result) => {
    revise(result);

    expect(revisions().listByRun("run-1")).toEqual([
      { ...REQUEST, number: 1, result, ...SPENT },
    ]);
  });

  test("lists a drawn revision without its HTML", () => {
    revise(drawn("<p>Second</p>"));

    expect(revisions().listByRun("run-1")[0]?.result).toEqual({
      outcome: "drawn",
      reason: null,
    });
  });

  test("numbers the revisions of each run from one, in the order of the requests", () => {
    revise(drawn("<p>Second</p>"));
    revise({ outcome: "failed", reason: "no_mockup" });

    expect([
      revisions().listByRun("run-1").length,
      revisions().request({ ...REQUEST, runId: "run-2" }),
      revisions()
        .listByRun("run-1")
        .map(({ number }) => number),
    ]).toEqual([2, 1, [1, 2]]);
  });

  test("refuses a second open revision of the run", () => {
    revisions().request(REQUEST);

    expect(() => revisions().request(REQUEST)).toThrow(
      "The run run-1 already has an open mockup revision",
    );
  });

  test("refuses a second open revision by the index too", () => {
    revisions().request(REQUEST);

    expect(() =>
      db
        .insert(runMockupRevisions)
        .values({
          runId: "run-1",
          number: 2,
          note: "",
          places: "[]",
          costUsd: 0,
          activeMs: 0,
          requestedAt: ASKED,
        })
        .run(),
    ).toThrow();
  });

  test("refuses a revision of a design that a person approved", () => {
    approve();

    expect(() => revisions().request(REQUEST)).toThrow(
      "The design of the run run-1 is already approved",
    );
  });

  test("writes no result once a person approved the design", () => {
    const number = revisions().request(REQUEST);
    approve();

    expect(() =>
      revisions().finish({
        runId: "run-1",
        number,
        ...SPENT,
        ...drawn("<p>Late</p>"),
      }),
    ).toThrow("The design of the run run-1 is already approved");
    expect(currentHtml()).toBe("<p>First</p>");
  });

  test("writes the result only once", () => {
    const number = revise(drawn("<p>Second</p>"));

    expect(() =>
      revisions().finish({
        runId: "run-1",
        number,
        ...SPENT,
        ...drawn("<p>Again</p>"),
      }),
    ).toThrow("The run run-1 has no open mockup revision 1");
    expect(currentHtml()).toBe("<p>Second</p>");
  });

  test.each<[string, Partial<typeof runMockupRevisions.$inferInsert>]>([
    ["an unknown outcome", { outcome: "won" }],
    ["an outcome of the first mockup only", { outcome: "not_needed" }],
    ["an unknown reason of a failure", { outcome: "failed", reason: "x" }],
    ["an unknown reason of a skip", { outcome: "skipped", reason: "x" }],
    ["no reason beside a decline", { outcome: "declined", reason: null }],
    ["no digest", { digest: null }],
  ])("lists a row with %s as a failure that says so", (_name, values) => {
    corrupt(revise(drawn("<p>Second</p>")), { reason: "x", ...values });

    expect(revisions().listByRun("run-1")[0]?.result).toEqual(UNREADABLE);
  });

  test.each(["[", '["3"]', "[-1]", "null"])(
    "tells places that cannot be read (%s) from no places",
    (places) => {
      corrupt(revisions().request(REQUEST), { places });

      expect(revisions().listByRun("run-1")[0]?.places).toBeNull();
    },
  );
});

// 今の見本。見本の読み出しと、設計の読み出しが、同じ直しを指すことを確かめる。
describe("the current mockup of a revised design", () => {
  const read = () => {
    const design = designs().findByRun("run-1");
    return {
      html: currentHtml(),
      version: design?.mockupVersion,
      openQuestions: design?.openQuestions,
    };
  };
  const OWN = "Should the search ignore case?";

  test("is the first one, as version 0, until a revision is drawn", () => {
    expect(read()).toEqual({
      html: "<p>First</p>",
      version: 0,
      openQuestions: [OWN, "Should the count show?"],
    });
  });

  test("is the latest drawn revision, with only its own open points", () => {
    revise(drawn("<p>Second</p>", "Second?"));
    revise(drawn("<p>Third</p>", "Third?"));

    expect(read()).toEqual({
      html: "<p>Third</p>",
      version: 2,
      openQuestions: [OWN, "Third?"],
    });
  });

  test("carries what the revision spent and when it finished", () => {
    revise(drawn("<p>Second</p>"));

    expect(mockups().findByRun("run-1")).toEqual({
      runId: "run-1",
      costUsd: 0.3,
      activeMs: 1000,
      createdAt: DONE,
      ...drawn("<p>Second</p>"),
    });
  });

  test("dates from the request when the row lost the time it finished", () => {
    corrupt(revise(drawn("<p>Second</p>")), { finishedAt: null });

    expect(mockups().findByRun("run-1")?.createdAt).toEqual(ASKED);
  });

  test.each<[string, MockupRevisionResult | null]>([
    ["is open", null],
    ["was declined", { outcome: "declined", reason: "Against the design." }],
    ["failed", { outcome: "failed", reason: "no_mockup" }],
    ["was skipped", { outcome: "skipped", reason: "time_short" }],
  ])("stays, with its digest, when a later revision %s", (_name, result) => {
    revise(drawn("<p>Second</p>", "Second?"));
    const before = designs().findByRun("run-1");
    if (result === null) revisions().request(REQUEST);
    else revise(result);

    expect([designs().findByRun("run-1"), currentHtml()]).toEqual([
      before,
      "<p>Second</p>",
    ]);
  });

  test("gives the design another digest, and keeps the rest of the design", () => {
    const before = designs().findByRun("run-1");
    revise(drawn("<p>Second</p>", "Should the count show?"));
    const after = designs().findByRun("run-1");

    expect(after?.digest).not.toBe(before?.digest);
    expect({ ...after, digest: "", mockupVersion: 0 }).toEqual({
      ...before,
      digest: "",
      mockupVersion: 0,
    });
  });

  test("is the same in every read of the design", () => {
    revise(drawn("<p>Second</p>", "Second?"));
    const found = designs().findByRun("run-1");

    expect(designs().findLatestOfFlow("run-1")).toEqual(
      expect.objectContaining({ ...found }),
    );
    expect(designs().listByWorkItem("item-1").get("run-1")).toEqual(found);
  });

  test("does not reach another run", () => {
    designs().record({ ...DESIGN, runId: "run-2" });
    revise(drawn("<p>Second</p>"));

    expect([
      mockups().findByRun("run-2"),
      designs().findByRun("run-2")?.mockupVersion,
      designs().listByWorkItem("item-1").get("run-2")?.mockup,
    ]).toEqual([undefined, undefined, undefined]);
  });

  test("is no mockup when only the HTML of the latest revision is broken, and points at no other revision", () => {
    revise(drawn("<p>Second</p>", "Second?"));
    const number = revise(drawn("<p>Third</p>", "Third?"));
    const before = designs().findByRun("run-1")?.digest;
    corrupt(number, { html: "<p>Changed</p>" });

    expect([read(), designs().findByRun("run-1")?.digest]).toEqual([
      {
        html: "unreadable_record",
        version: 2,
        openQuestions: [OWN, "Third?"],
      },
      before,
    ]);
  });

  test("does not go back to the mockup before when the latest revision cannot be read", () => {
    const number = revise(drawn("<p>Second</p>", "Second?"));
    corrupt(number, { openPoints: "[" });

    expect([read(), designs().findByRun("run-1")?.mockup]).toEqual([
      { html: "unreadable_record", version: 1, openQuestions: [OWN] },
      UNREADABLE,
    ]);
  });
});
