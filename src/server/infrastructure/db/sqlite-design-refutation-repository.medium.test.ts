import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { NewRunDesign } from "@/server/domain/design";
import type {
  DecidedObjection,
  DesignDraftRecord,
  ReceivedObjections,
  RefutationResult,
} from "@/server/domain/design-refutation";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runDesignRefutations } from "@/server/infrastructure/db/schema";
import { createSqliteDesignRefutationRepository } from "@/server/infrastructure/db/sqlite-design-refutation-repository";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-24T00:00:00.000Z");

const CONTENT = {
  summary: "Add a search box",
  approach: "Filter the list.",
  files: ["src/list.ts"],
  openQuestions: [],
  details: { impact: "None.", sections: [] },
};

const DRAFT: DesignDraftRecord = {
  runId: "run-1",
  draft: CONTENT,
  draftCostUsd: 1.5,
  draftActiveMs: 4000,
  createdAt: AT,
};

const RECEIVED: ReceivedObjections = {
  objections: [
    {
      label: "must",
      about: "approach",
      title: "The filter drops the tags",
      body: "A tag never matches.",
      evidence: [{ kind: "code", path: "src/list.ts", line: 12 }],
    },
  ],
  dropped: [{ label: "imo", title: "Rename it", reason: "no_evidence" }],
};

const DECIDED: readonly DecidedObjection[] = RECEIVED.objections.map(
  (objection) => ({
    ...objection,
    answer: { status: "fixed", reason: "Match the tags too." },
  }),
);

const REFUTED: RefutationResult = {
  outcome: "refuted",
  reason: null,
  objections: DECIDED,
  dropped: RECEIVED.dropped,
  answerStop: null,
};

const USED = { runId: "run-1", costUsd: 0.9, activeMs: 2000 };

const DESIGN: NewRunDesign = {
  ...CONTENT,
  summary: "Search titles and tags",
  runId: "run-1",
  costUsd: 2,
  activeMs: 5000,
  createdAt: new Date("2026-12-24T01:00:00.000Z"),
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
  const runs = createSqliteRunRepository(db);
  for (const id of ["run-1", "run-2"]) {
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id,
      workItemId: "item-1",
      attempt: 1,
      repository: "acme/web",
      branch: `feature/afk-${id}`,
      startedAt: AT,
    });
  }
});

afterEach(() => {
  db.$client.close();
});

const repositoryOf = () => createSqliteDesignRefutationRepository(db);

// 保存した行を、読めない形に書き換える。
const corrupt = (values: Partial<typeof runDesignRefutations.$inferInsert>) => {
  db.update(runDesignRefutations)
    .set(values)
    .where(eq(runDesignRefutations.runId, "run-1"))
    .run();
};

describe("createSqliteDesignRefutationRepository", () => {
  test("finds nothing for a run without a design", () => {
    expect(repositoryOf().findByRun("run-1")).toBeUndefined();
  });

  test("reads back the draft of a design that is not refuted yet", () => {
    const repository = repositoryOf();
    repository.start(DRAFT);

    expect(repository.findByRun("run-1")).toEqual({
      state: "drafted",
      ...DRAFT,
    });
  });

  test("replaces the draft of the same run, with nothing of the old row", () => {
    const repository = repositoryOf();
    repository.start(DRAFT);
    repository.recordObjections("run-1", RECEIVED);

    repository.start({ ...DRAFT, draftCostUsd: 3 });

    expect(repository.findByRun("run-1")).toEqual({
      state: "drafted",
      ...DRAFT,
      draftCostUsd: 3,
    });
  });

  test("reads back the objections that wait for an answer", () => {
    const repository = repositoryOf();
    repository.start(DRAFT);
    repository.recordObjections("run-1", RECEIVED);

    expect(repository.findByRun("run-1")).toEqual({
      state: "objected",
      ...DRAFT,
      ...RECEIVED,
    });
  });

  test.each<[string, RefutationResult]>([
    ["with answers", REFUTED],
    [
      "without an answer",
      {
        ...REFUTED,
        objections: RECEIVED.objections.map((one) => ({
          ...one,
          answer: null,
        })),
        answerStop: "time_cap",
      },
    ],
    ["that failed", { outcome: "failed", reason: "no_report" }],
    ["that was skipped", { outcome: "skipped", reason: "budget_short" }],
  ])("reads back a finished refutation %s", (_name, result) => {
    const repository = repositoryOf();
    repository.start(DRAFT);

    repository.finish({ ...USED, ...result }, DESIGN);

    expect(repository.findByRun("run-1")).toEqual({
      state: "finished",
      createdAt: AT,
      ...USED,
      ...result,
    });
  });

  test("records the design of the run when it finishes", () => {
    const repository = repositoryOf();
    repository.start(DRAFT);

    repository.finish({ ...USED, ...REFUTED }, DESIGN);

    expect(
      createSqliteRunDesignRepository(db).findByRun("run-1")?.summary,
    ).toBe("Search titles and tags");
  });

  test("keeps the row unfinished when the design cannot be recorded", () => {
    const repository = repositoryOf();
    createSqliteRunDesignRepository(db).record(DESIGN);
    repository.start(DRAFT);

    expect(() => repository.finish({ ...USED, ...REFUTED }, DESIGN)).toThrow();
    expect(repository.findByRun("run-1")?.state).toBe("drafted");
  });

  test("lists only the finished refutations of an item", () => {
    const repository = repositoryOf();
    repository.start(DRAFT);
    repository.finish({ ...USED, ...REFUTED }, DESIGN);
    repository.start({ ...DRAFT, runId: "run-2" });

    expect([...repository.listByWorkItem("item-1").keys()]).toEqual(["run-1"]);
  });
});

describe("a row that cannot be read back", () => {
  const silent = () => spyOn(console, "error").mockImplementation(() => {});

  test.each<[string, Partial<typeof runDesignRefutations.$inferInsert>]>([
    ["an unknown outcome", { outcome: "won" }],
    ["a reason beside an outcome that has none", { reason: "no_report" }],
    ["objections in another shape", { objections: "[{}]" }],
    ["dropped objections in another shape", { dropped: "{" }],
    ["an unknown reason for no answer", { answerStop: "bored" }],
    ["an unknown reason of a failure", { outcome: "failed", reason: "x" }],
    ["an unknown reason of a skip", { outcome: "skipped", reason: "x" }],
  ])(
    "is a failure that says so for a finished row with %s",
    (_name, values) => {
      const logged = silent();
      const repository = repositoryOf();
      repository.start(DRAFT);
      repository.finish({ ...USED, ...REFUTED }, DESIGN);
      corrupt(values);

      const found = repository.findByRun("run-1");
      logged.mockRestore();

      expect(found).toEqual({
        state: "finished",
        createdAt: AT,
        ...USED,
        outcome: "failed",
        reason: "unreadable_record",
      });
    },
  );

  test.each<[string, Partial<typeof runDesignRefutations.$inferInsert>]>([
    ["a draft in another shape", { draft: "{}" }],
    ["an unknown state", { state: "waiting" }],
    ["objections in another shape", { objections: "[{}]" }],
    ["dropped objections in another shape", { dropped: null }],
  ])("counts as no record for an unfinished row with %s", (_name, values) => {
    const logged = silent();
    const repository = repositoryOf();
    repository.start(DRAFT);
    repository.recordObjections("run-1", RECEIVED);
    corrupt(values);

    const found = repository.findByRun("run-1");
    logged.mockRestore();

    expect(found).toBeUndefined();
  });

  test("is logged once, without its text", () => {
    const logged = silent();
    const repository = repositoryOf();
    repository.start(DRAFT);
    corrupt({ draft: "{}" });

    repository.findByRun("run-1");
    repository.findByRun("run-1");
    const calls = [...logged.mock.calls];
    logged.mockRestore();

    expect(calls).toEqual([
      ["Unreadable design refutation record in run run-1"],
    ]);
  });
});
