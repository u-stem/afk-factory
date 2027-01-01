import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { GivenAnswer } from "@/server/domain/gate-answers";
import type { NewRunRequirements } from "@/server/domain/requirements";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  createSqliteRunDesignRepository,
  digestOfDesign,
} from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import {
  createSqliteRunRequirementsRepository,
  digestOfRequirements,
} from "@/server/infrastructure/db/sqlite-run-requirements-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");

const REQUIREMENTS: NewRunRequirements = {
  runId: "run-1",
  summary: "Readers can search the posts by title",
  acceptanceCriteria: [
    "Typing in the box narrows the list to matching titles",
    "Clearing the box shows every post again",
  ],
  constraints: [],
  outOfScope: ["Searching the body of a post"],
  openQuestions: ["Should the search ignore case?"],
  costUsd: 0.75,
  activeMs: 4000,
  createdAt: new Date("2026-12-01T01:00:00.000Z"),
};

let db: AppDatabase;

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
      branch: `feature/afk-${id}`,
      startedAt: CREATED_AT,
    });
  }
});

afterEach(() => {
  db.$client.close();
});

describe("digestOfRequirements", () => {
  test("is 64 hexadecimal characters", () => {
    expect(digestOfRequirements(REQUIREMENTS)).toMatch(/^[0-9a-f]{64}$/);
  });

  test("is the same for the same design", () => {
    expect(digestOfRequirements({ ...REQUIREMENTS })).toBe(
      digestOfRequirements(REQUIREMENTS),
    );
  });

  test("is another value for requirements that differs in one character", () => {
    expect(
      digestOfRequirements({
        ...REQUIREMENTS,
        acceptanceCriteria: [...REQUIREMENTS.acceptanceCriteria, "More"],
      }),
    ).not.toBe(digestOfRequirements(REQUIREMENTS));
  });

  test("does not depend on the cost, the time or the run", () => {
    const other: NewRunRequirements = {
      ...REQUIREMENTS,
      runId: "run-2",
      costUsd: 9,
      activeMs: 1,
    };

    expect(digestOfRequirements(other)).toBe(
      digestOfRequirements(REQUIREMENTS),
    );
  });
});

describe("createSqliteRunRequirementsRepository", () => {
  test("reads back requirements with its digest, cost and time", () => {
    const repository = createSqliteRunRequirementsRepository(db);
    repository.record(REQUIREMENTS);

    expect(repository.findByRun("run-1")).toEqual({
      ...REQUIREMENTS,
      digest: digestOfRequirements(REQUIREMENTS),
      approvedAt: null,
      approvedDigest: null,
      approvedEntry: null,
    });
  });

  test("finds nothing for a run without requirements", () => {
    expect(
      createSqliteRunRequirementsRepository(db).findByRun("run-2"),
    ).toBeUndefined();
  });

  test("refuses a second design of the run, naming the run", () => {
    const repository = createSqliteRunRequirementsRepository(db);
    repository.record(REQUIREMENTS);

    expect(() =>
      repository.record({ ...REQUIREMENTS, summary: "Another summary" }),
    ).toThrow("The run run-1 already has requirements");
  });

  test("keeps the first design when it refuses a second", () => {
    const repository = createSqliteRunRequirementsRepository(db);
    repository.record(REQUIREMENTS);
    expect(() =>
      repository.record({ ...REQUIREMENTS, summary: "Another summary" }),
    ).toThrow();

    expect(repository.findByRun("run-1")?.summary).toBe(
      "Readers can search the posts by title",
    );
  });

  // 承認は、タスクの状態の変更と同じトランザクションで書く(`StatusChange.designApproval`)。
  describe("the approval", () => {
    const AT = new Date("2026-12-01T02:00:00.000Z");

    // 承認は、門で一時停止しているタスクに書く(一時停止から一時停止へ)。
    beforeEach(() => {
      const items = createSqliteWorkItemRepository(db);
      const start = { at: AT, actor: "factory", runId: null } as const;
      items.setStatus("item-1", "todo", "running", {
        ...start,
        reason: "start",
      });
      items.setStatus("item-1", "running", "paused", {
        ...start,
        reason: "requirements_written",
      });
    });

    function approve(
      digest: string,
      at: Date,
      runId: string | null = "run-1",
      answers: readonly GivenAnswer[] = [],
    ): boolean {
      return createSqliteWorkItemRepository(db).setStatus(
        "item-1",
        "paused",
        "paused",
        {
          at,
          actor: "human",
          reason: "requirements_approved",
          runId,
          approval: {
            document: "requirements",
            digest,
            entry: "mcp",
            answers,
          },
        },
      );
    }

    test("writes the approved digest and the time next to the requirements", () => {
      const repository = createSqliteRunRequirementsRepository(db);
      repository.record(REQUIREMENTS);

      approve(digestOfRequirements(REQUIREMENTS), AT);

      expect(repository.findByRun("run-1")).toEqual(
        expect.objectContaining({
          approvedAt: AT,
          approvedDigest: digestOfRequirements(REQUIREMENTS),
        }),
      );
    });

    const [POINT = "none"] = REQUIREMENTS.openQuestions;

    test("reads back the answers of the person with the points, under the same digest", () => {
      const repository = createSqliteRunRequirementsRepository(db);
      repository.record(REQUIREMENTS);

      approve(digestOfRequirements(REQUIREMENTS), AT, "run-1", [
        { question: "Which?", points: [POINT], answer: "Yes" },
      ]);

      const found = repository.findByRun("run-1");
      expect([found?.openQuestions[0], found?.digest]).toEqual([
        `${POINT} → 人の答え: 「Which?」には「Yes」`,
        digestOfRequirements(REQUIREMENTS),
      ]);
    });

    test("reads back the answers that came with the approval of the design", () => {
      const repository = createSqliteRunRequirementsRepository(db);
      repository.record(REQUIREMENTS);
      const design = {
        summary: "Add a box",
        approach: "Filter the list.",
        files: [],
        openQuestions: [],
      };
      createSqliteRunDesignRepository(db).record({
        ...design,
        runId: "run-1",
        costUsd: 1,
        activeMs: 1000,
        createdAt: AT,
      });

      createSqliteWorkItemRepository(db).setStatus(
        "item-1",
        "paused",
        "paused",
        {
          at: AT,
          actor: "human",
          reason: "design_approved",
          runId: "run-1",
          approval: {
            document: "design",
            digest: digestOfDesign(design),
            entry: "mcp",
            requirements: {
              runId: "run-1",
              digest: digestOfRequirements(REQUIREMENTS),
              answers: [{ question: "Which?", points: [POINT], answer: "Yes" }],
            },
          },
        },
      );

      expect(repository.findByRun("run-1")?.openQuestions[0]).toBe(
        `${POINT} → 人の答え: 「Which?」には「Yes」`,
      );
    });

    test("does not read back a row whose answers are broken, and tells so in the log", () => {
      const error = spyOn(console, "error").mockImplementation(() => {});
      const repository = createSqliteRunRequirementsRepository(db);
      repository.record(REQUIREMENTS);
      db.run(sql`UPDATE run_requirements SET approved_answers = '{'`);

      const found = repository.findByRun("run-1");
      const logged = error.mock.calls.length;
      error.mockRestore();

      expect([found, logged]).toEqual([undefined, 1]);
    });

    test("reads back the entry that the approval came from", () => {
      const repository = createSqliteRunRequirementsRepository(db);
      repository.record(REQUIREMENTS);

      approve(digestOfRequirements(REQUIREMENTS), AT);

      expect(repository.findByRun("run-1")?.approvedEntry).toBe("mcp");
    });

    test("reads no entry for an approval that has none", () => {
      const repository = createSqliteRunRequirementsRepository(db);
      repository.record(REQUIREMENTS);
      approve(digestOfRequirements(REQUIREMENTS), AT);

      db.run(sql`UPDATE run_requirements SET approved_entry = NULL`);

      expect(repository.findByRun("run-1")?.approvedEntry).toBeNull();
    });

    test("reads an entry that it does not know as none, and keeps the approval", () => {
      const repository = createSqliteRunRequirementsRepository(db);
      repository.record(REQUIREMENTS);
      approve(digestOfRequirements(REQUIREMENTS), AT);

      db.run(sql`UPDATE run_requirements SET approved_entry = 'robot'`);

      expect(repository.findByRun("run-1")).toEqual(
        expect.objectContaining({
          approvedAt: AT,
          approvedDigest: digestOfRequirements(REQUIREMENTS),
          approvedEntry: null,
        }),
      );
    });

    test("does not change an approval that is already written", () => {
      const repository = createSqliteRunRequirementsRepository(db);
      repository.record(REQUIREMENTS);
      approve("d1", AT);

      approve("d2", new Date("2026-12-01T03:00:00.000Z"));

      expect(repository.findByRun("run-1")).toEqual(
        expect.objectContaining({
          approvedAt: AT,
          approvedDigest: "d1",
        }),
      );
    });

    test("still writes the status change when the approval is already written", () => {
      createSqliteRunRequirementsRepository(db).record(REQUIREMENTS);
      approve("d1", AT);

      expect(approve("d2", AT)).toBe(true);
    });

    test("writes nothing for a run without requirements", () => {
      expect(approve("d1", AT, "run-2")).toBe(true);
    });

    test("writes nothing for a change without a run", () => {
      const repository = createSqliteRunRequirementsRepository(db);
      repository.record(REQUIREMENTS);

      approve("d1", AT, null);

      expect(repository.findByRun("run-1")?.approvedAt).toBeNull();
    });

    test("leaves the requirements alone when the status was different", () => {
      const repository = createSqliteRunRequirementsRepository(db);
      repository.record(REQUIREMENTS);
      createSqliteWorkItemRepository(db).setStatus(
        "item-1",
        "running",
        "paused",
        {
          at: AT,
          actor: "human",
          reason: "requirements_approved",
          runId: "run-1",
          approval: {
            document: "requirements",
            digest: "d1",
            entry: "screen",
          },
        },
      );

      expect(repository.findByRun("run-1")?.approvedAt).toBeNull();
    });

    test("writes the requirements approved together with the design of another run", () => {
      const repository = createSqliteRunRequirementsRepository(db);
      repository.record(REQUIREMENTS);

      createSqliteWorkItemRepository(db).setStatus(
        "item-1",
        "paused",
        "paused",
        {
          at: AT,
          actor: "human",
          reason: "design_approved",
          runId: "run-2",
          approval: {
            document: "design",
            digest: "design-digest",
            entry: "mcp",
            requirements: { runId: "run-1", digest: "d1" },
          },
        },
      );

      expect(repository.findByRun("run-1")).toEqual(
        expect.objectContaining({
          approvedAt: AT,
          approvedEntry: "mcp",
          approvedDigest: "d1",
        }),
      );
    });

    test("leaves the content and the digest of the requirements as they were", () => {
      const repository = createSqliteRunRequirementsRepository(db);
      repository.record(REQUIREMENTS);
      approve("d1", AT);

      expect(repository.findByRun("run-1")).toMatchObject({
        summary: REQUIREMENTS.summary,
        digest: digestOfRequirements(REQUIREMENTS),
      });
    });
  });

  test("lists the requirementss of the runs of an item, by run", () => {
    const repository = createSqliteRunRequirementsRepository(db);
    repository.record(REQUIREMENTS);
    repository.record({ ...REQUIREMENTS, runId: "run-2", summary: "Second" });
    repository.record({
      ...REQUIREMENTS,
      runId: "run-3",
      summary: "Other item",
    });

    expect(
      [...repository.listByWorkItem("item-1")].map(([runId, design]) => [
        runId,
        design.summary,
      ]),
    ).toEqual([
      ["run-1", "Readers can search the posts by title"],
      ["run-2", "Second"],
    ]);
  });

  test("lists nothing for an item whose runs have no requirements", () => {
    expect(
      createSqliteRunRequirementsRepository(db).listByWorkItem("item-2").size,
    ).toBe(0);
  });

  describe("with a row that cannot be read", () => {
    beforeEach(() => {
      createSqliteRunRequirementsRepository(db).record(REQUIREMENTS);
      db.run(sql`UPDATE run_requirements SET requirements = 'not json'`);
    });

    test("treats the row as no requirements", () => {
      const spy = spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(
          createSqliteRunRequirementsRepository(db).findByRun("run-1"),
        ).toBeUndefined();
      } finally {
        spy.mockRestore();
      }
    });

    test("leaves the row out of the list of the item", () => {
      const spy = spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(
          createSqliteRunRequirementsRepository(db).listByWorkItem("item-1")
            .size,
        ).toBe(0);
      } finally {
        spy.mockRestore();
      }
    });

    test("writes the id of the run once, and not the text of the row", () => {
      const spy = spyOn(console, "error").mockImplementation(() => {});
      try {
        const repository = createSqliteRunRequirementsRepository(db);
        repository.findByRun("run-1");
        repository.findByRun("run-1");
        expect(spy.mock.calls).toEqual([
          ["Unreadable requirements record in run run-1"],
        ]);
      } finally {
        spy.mockRestore();
      }
    });

    test("refuses a new design for the run of the unreadable row", () => {
      const repository = createSqliteRunRequirementsRepository(db);

      expect(() => repository.record(REQUIREMENTS)).toThrow(
        "The run run-1 already has requirements",
      );
    });
  });

  describe("with a row whose digest is not the digest of its text", () => {
    beforeEach(() => {
      createSqliteRunRequirementsRepository(db).record(REQUIREMENTS);
      db.run(sql`UPDATE run_requirements SET digest = 'stale'`);
    });

    test("treats the row as no requirements", () => {
      const spy = spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(
          createSqliteRunRequirementsRepository(db).findByRun("run-1"),
        ).toBeUndefined();
      } finally {
        spy.mockRestore();
      }
    });

    test("leaves the row out of the list of the item", () => {
      const spy = spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(
          createSqliteRunRequirementsRepository(db).listByWorkItem("item-1")
            .size,
        ).toBe(0);
      } finally {
        spy.mockRestore();
      }
    });

    test("writes the id of the run once", () => {
      const spy = spyOn(console, "error").mockImplementation(() => {});
      try {
        const repository = createSqliteRunRequirementsRepository(db);
        repository.findByRun("run-1");
        repository.findByRun("run-1");
        expect(spy.mock.calls).toEqual([
          ["Unreadable requirements record in run run-1"],
        ]);
      } finally {
        spy.mockRestore();
      }
    });
  });
});
