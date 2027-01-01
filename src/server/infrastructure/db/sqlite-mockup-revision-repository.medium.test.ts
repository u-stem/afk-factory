import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { NewRunDesign } from "@/server/domain/design";
import type { MockupResult } from "@/server/domain/design-mockup";
import type {
  MockupPlace,
  MockupRevisionResult,
} from "@/server/domain/mockup-revision";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  runDesigns,
  runMockupRevisions,
} from "@/server/infrastructure/db/schema";
import { createSqliteDesignMockupRepository } from "@/server/infrastructure/db/sqlite-design-mockup-repository";
import {
  createSqliteMockupRevisionRepository,
  insertMockupRevision,
} from "@/server/infrastructure/db/sqlite-mockup-revision-repository";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteRunSessionRepository } from "@/server/infrastructure/db/sqlite-run-session-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-25T00:00:00.000Z");
const ASKED = new Date("2026-12-25T01:00:00.000Z");
const DONE = new Date("2026-12-25T01:05:00.000Z");

const FIRST: MockupResult = {
  outcome: "drawn",
  reason: null,
  html: "<p>First</p>",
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

const drawn = (html: string, ...openPoints: string[]) =>
  ({
    outcome: "drawn",
    reason: null,
    html,
    assumptions: ["The box is on the left."],
    openPoints,
  }) as const;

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

const PLACE: MockupPlace = {
  number: 3,
  label: "Search",
  heading: null,
  tag: "button",
  nth: 2,
  html: "<button>Search</button>",
};

const REQUEST = {
  runId: "run-1",
  note: "Move the box.",
  entry: null,
  places: [PLACE],
  requestedAt: ASKED,
};

const request = () => insertMockupRevision(db, REQUEST);

const SPENT = { costUsd: 0.3, activeMs: 1000, finishedAt: DONE };

function revise(result: MockupRevisionResult): number {
  const number = request();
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
    expect([request(), revisions().listByRun("run-1")]).toEqual([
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

  test("lists the revisions of an item by their run", () => {
    revise(drawn("<p>Second</p>"));
    request();
    insertMockupRevision(db, { ...REQUEST, runId: "run-2" });

    const listed = revisions().listByWorkItem("item-1");
    expect([...listed.keys()].toSorted()).toEqual(["run-1", "run-2"]);
    expect(listed.get("run-1")).toEqual(revisions().listByRun("run-1"));
    expect(revisions().listByWorkItem("item-2").size).toBe(0);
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
      insertMockupRevision(db, { ...REQUEST, runId: "run-2" }),
      revisions()
        .listByRun("run-1")
        .map(({ number }) => number),
    ]).toEqual([2, 1, [1, 2]]);
  });

  test("refuses a second open revision of the run", () => {
    request();

    expect(() => request()).toThrow(
      "The run run-1 already has an open mockup revision",
    );
  });

  test("refuses a second open revision by the index too", () => {
    request();

    expect(() =>
      db
        .insert(runMockupRevisions)
        .values({
          runId: "run-1",
          number: 2,
          note: "",
          entry: null,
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

    expect(() => request()).toThrow(
      "The design of the run run-1 is already approved",
    );
  });

  test("writes no result once a person approved the design", () => {
    const number = request();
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

  test.each(["[", "[3]", '[{"number":0}]', "null"])(
    "tells places that cannot be read (%s) from no places",
    (places) => {
      corrupt(request(), { places });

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
    if (result === null) request();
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

  test("gives the design what the revised mockup assumes", () => {
    const assumptions = ["The box is on the right."];
    revise({ ...drawn("<p>Second</p>"), assumptions });

    expect(designs().findByRun("run-1")?.mockup).toEqual({
      outcome: "drawn",
      reason: null,
      assumptions,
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

describe("redoMockup", () => {
  const PAUSED = new Date("2026-12-25T00:30:00.000Z");
  const items = () => createSqliteWorkItemRepository(db);
  const run = () => createSqliteRunRepository(db).findById("run-1");

  // 設計の門で、頼む30分前から止めておく。その前にも、1秒止まっていた。
  beforeEach(() => {
    items().setStatus("item-1", "todo", "running", {
      at: AT,
      actor: "factory",
      reason: "start",
      runId: "run-1",
    });
    items().setStatus("item-1", "running", "paused", {
      at: PAUSED,
      actor: "factory",
      reason: "design_written",
      runId: "run-1",
      run: {
        result: "paused",
        pauseReason: "design_review",
        pausedAt: PAUSED,
        pausedMs: 1000,
      },
    });
  });

  const redo = (runId = "run-1", workItemId = "item-1") =>
    items().redoMockup({
      workItemId,
      runId,
      note: REQUEST.note,
      entry: "screen",
      places: REQUEST.places,
      change: { at: ASKED, actor: "human", reason: "mockup_redone" },
    });

  test("adds the revision, and pauses the run from the time of the request", () => {
    expect([
      redo(),
      revisions().listByRun("run-1"),
      run(),
      items().lastStatusChange("item-1"),
    ]).toEqual([
      true,
      [
        {
          ...REQUEST,
          entry: "screen",
          number: 1,
          result: null,
          costUsd: 0,
          activeMs: 0,
          finishedAt: null,
        },
      ],
      expect.objectContaining({
        result: "paused",
        pauseReason: "mockup_redo",
        pausedAt: ASKED,
        resumeRequestedAt: ASKED,
      }),
      expect.objectContaining({ from: "paused", reason: "mockup_redone" }),
    ]);
  });

  test("keeps the time that the run was paused before the request", () => {
    redo();

    expect(run()?.pausedMs).toBe(1000 + 30 * 60_000);
  });

  test("keeps the paused time as it is when the row lost the time it stopped", () => {
    createSqliteRunRepository(db).update("run-1", { pausedAt: null });
    redo();

    expect(run()?.pausedMs).toBe(1000);
  });

  test.each<[string, () => unknown]>([
    ["the design is approved", approve],
    ["the design is gone", () => db.delete(runDesigns).run()],
    ["another revision is open", request],
    [
      "the run was resumed",
      () =>
        createSqliteRunRepository(db).update("run-1", {
          resumeRequestedAt: ASKED,
        }),
    ],
    [
      "the run waits for something else",
      () =>
        createSqliteRunRepository(db).update("run-1", { pauseReason: "user" }),
    ],
    [
      "the item is not paused",
      () =>
        items().setStatus("item-1", "paused", "running", {
          at: ASKED,
          actor: "human",
          reason: "resume",
          runId: "run-1",
        }),
    ],
  ])("writes nothing when %s", (_name, change) => {
    change();
    const before = [run(), revisions().listByRun("run-1")];

    expect(redo()).toBe(false);
    expect([run(), revisions().listByRun("run-1")]).toEqual(before);
  });

  test("writes nothing for a run of another item", () => {
    expect(redo("run-1", "item-2")).toBe(false);
  });
});

// 終えていない直しが、いままでに使った分。設計は2米ドルと5秒、最初の見本は0.4米ドルと2秒を使ってある。
describe("what an open revision has spent", () => {
  const session = (costUsd: number, activeMs: number) => {
    const save = (role: "design" | "requirements") =>
      createSqliteRunSessionRepository(db).save({
        runId: "run-1",
        role,
        sessionId: "s",
        costUsd,
        settledCostUsd: 0,
        activeMs,
      });
    save("design");
    // ほかの役割の分は、数えない。
    save("requirements");
  };
  const spent = () => {
    const { costUsd, activeMs } = revisions().listByRun("run-1").at(-1) ?? {};
    return { costUsd, activeMs };
  };

  test("is the rest of the role of the design, without the design, the first mockup, and the revisions before", () => {
    revise(drawn("<p>Second</p>"));
    request();
    session(3.2, 9000);

    expect(spent()).toEqual({ costUsd: expect.closeTo(0.5), activeMs: 1000 });
    expect(revisions().listByWorkItem("item-1").get("run-1")).toEqual(
      revisions().listByRun("run-1"),
    );
  });

  test("is told even when the design cannot be read back", () => {
    request();
    session(3.4, 8000);
    db.update(runDesigns).set({ design: "[" }).run();

    expect(spent()).toEqual({ costUsd: expect.closeTo(1), activeMs: 1000 });
  });

  // 金額の引き算は、浮動小数点の丸めで、0 からわずかにずれることがある。使っていない直しを、始めた直しと取り違えない。
  test("is exactly nothing before it starts, whatever the rounding of the costs", () => {
    revise(drawn("<p>Second</p>"));
    request();
    session(2.7 + 1e-15, 8000);

    expect(spent()).toEqual({ costUsd: 0, activeMs: 0 });
  });

  // 設計を書いた起動の記録が残っていない実行では、役割の合計のほうが小さい。
  test("is never negative", () => {
    request();
    session(1, 1000);

    expect(spent()).toEqual({ costUsd: 0, activeMs: 0 });
  });
});
