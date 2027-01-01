import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewRunDesign } from "@/server/domain/design";
import type { GivenAnswer } from "@/server/domain/gate-answers";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  createSqliteRunDesignRepository,
  digestOfDesign,
} from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");

const DESIGN: NewRunDesign = {
  runId: "run-1",
  summary: "Add a search box",
  approach: "Filter the posts by title.\n\n```ts\nfilter();\n```",
  files: ["src/list.ts", "src/list.test.ts"],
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

describe("digestOfDesign", () => {
  test("is 64 hexadecimal characters", () => {
    expect(digestOfDesign(DESIGN)).toMatch(/^[0-9a-f]{64}$/);
  });

  test("is the same for the same design", () => {
    expect(digestOfDesign({ ...DESIGN })).toBe(digestOfDesign(DESIGN));
  });

  test("is another value for a design that differs in one character", () => {
    expect(
      digestOfDesign({ ...DESIGN, approach: `${DESIGN.approach}.` }),
    ).not.toBe(digestOfDesign(DESIGN));
  });

  test("does not depend on the cost, the time or the run", () => {
    const other: NewRunDesign = {
      ...DESIGN,
      runId: "run-2",
      costUsd: 9,
      activeMs: 1,
    };

    expect(digestOfDesign(other)).toBe(digestOfDesign(DESIGN));
  });
});

describe("createSqliteRunDesignRepository", () => {
  test("reads back a design with its digest, cost and time", () => {
    const repository = createSqliteRunDesignRepository(db);
    repository.record(DESIGN);

    expect(repository.findByRun("run-1")).toEqual({
      ...DESIGN,
      digest: digestOfDesign(DESIGN),
      approvedAt: null,
      approvedDigest: null,
      approvedEntry: null,
    });
  });

  test("reads back a design with its split, under the digest of the split", () => {
    const repository = createSqliteRunDesignRepository(db);
    const design: NewRunDesign = {
      ...DESIGN,
      split: {
        children: [
          {
            title: "Add the box",
            description: "Put a box above the list.",
            criteria: [1],
            order: 1,
            dependsOn: [],
          },
        ],
        noSplitReason: "",
      },
    };
    repository.record(design);

    expect([
      repository.findByRun("run-1")?.split,
      repository.findByRun("run-1")?.digest,
    ]).toEqual([design.split, digestOfDesign(design)]);
  });

  test("finds nothing for a run without a design", () => {
    expect(
      createSqliteRunDesignRepository(db).findByRun("run-2"),
    ).toBeUndefined();
  });

  test("refuses a second design of the run, naming the run", () => {
    const repository = createSqliteRunDesignRepository(db);
    repository.record(DESIGN);

    expect(() =>
      repository.record({ ...DESIGN, summary: "Another summary" }),
    ).toThrow("The run run-1 already has a design");
  });

  test("keeps the first design when it refuses a second", () => {
    const repository = createSqliteRunDesignRepository(db);
    repository.record(DESIGN);
    expect(() =>
      repository.record({ ...DESIGN, summary: "Another summary" }),
    ).toThrow();

    expect(repository.findByRun("run-1")?.summary).toBe("Add a search box");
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
        reason: "design_written",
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
          reason: "design_approved",
          runId,
          approval: {
            document: "design",
            digest,
            entry: "mcp",
            answers,
          },
        },
      );
    }

    test("writes the approved digest and the time next to the design", () => {
      const repository = createSqliteRunDesignRepository(db);
      repository.record(DESIGN);

      approve(digestOfDesign(DESIGN), AT);

      expect(repository.findByRun("run-1")).toEqual(
        expect.objectContaining({
          approvedAt: AT,
          approvedDigest: digestOfDesign(DESIGN),
        }),
      );
    });

    const [POINT = "none"] = DESIGN.openQuestions;

    test("reads back the answers of the person with the points, under the same digest", () => {
      const repository = createSqliteRunDesignRepository(db);
      repository.record(DESIGN);

      approve(digestOfDesign(DESIGN), AT, "run-1", [
        { question: "Which?", points: [POINT], answer: "Yes" },
      ]);

      expect(repository.findByRun("run-1")).toMatchObject({
        openQuestions: [`${POINT} → 人の答え: 「Which?」には「Yes」`],
        answers: [{ question: "Which?", points: [POINT], answer: "Yes" }],
        digest: digestOfDesign(DESIGN),
      });
    });

    test("does not read back a row whose answers are broken, and tells so in the log", () => {
      const error = spyOn(console, "error").mockImplementation(() => {});
      const repository = createSqliteRunDesignRepository(db);
      repository.record(DESIGN);
      db.run(sql`UPDATE run_designs SET approved_answers = '{'`);

      const found = repository.findByRun("run-1");
      const logged = error.mock.calls.length;
      error.mockRestore();

      expect([found, logged]).toEqual([undefined, 1]);
    });

    test("reads back the entry that the approval came from", () => {
      const repository = createSqliteRunDesignRepository(db);
      repository.record(DESIGN);

      approve(digestOfDesign(DESIGN), AT);

      expect(repository.findByRun("run-1")?.approvedEntry).toBe("mcp");
    });

    test("reads an entry that it does not know as none, and keeps the approval", () => {
      const repository = createSqliteRunDesignRepository(db);
      repository.record(DESIGN);
      approve(digestOfDesign(DESIGN), AT);

      db.run(sql`UPDATE run_designs SET approved_entry = 'robot'`);

      expect(repository.findByRun("run-1")).toEqual(
        expect.objectContaining({
          approvedAt: AT,
          approvedDigest: digestOfDesign(DESIGN),
          approvedEntry: null,
        }),
      );
    });

    test("does not change an approval that is already written", () => {
      const repository = createSqliteRunDesignRepository(db);
      repository.record(DESIGN);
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
      createSqliteRunDesignRepository(db).record(DESIGN);
      approve("d1", AT);

      expect(approve("d2", AT)).toBe(true);
    });

    test("writes nothing for a run without a design", () => {
      expect(approve("d1", AT, "run-2")).toBe(true);
    });

    test("writes nothing for a change without a run", () => {
      const repository = createSqliteRunDesignRepository(db);
      repository.record(DESIGN);

      approve("d1", AT, null);

      expect(repository.findByRun("run-1")?.approvedAt).toBeNull();
    });

    test("leaves the design alone when the status was different", () => {
      const repository = createSqliteRunDesignRepository(db);
      repository.record(DESIGN);
      createSqliteWorkItemRepository(db).setStatus(
        "item-1",
        "running",
        "paused",
        {
          at: AT,
          actor: "human",
          reason: "design_approved",
          runId: "run-1",
          approval: {
            document: "design",
            digest: "d1",
            entry: "screen",
          },
        },
      );

      expect(repository.findByRun("run-1")?.approvedAt).toBeNull();
    });

    test("leaves the content and the digest of the design as they were", () => {
      const repository = createSqliteRunDesignRepository(db);
      repository.record(DESIGN);
      approve("d1", AT);

      expect(repository.findByRun("run-1")).toMatchObject({
        summary: DESIGN.summary,
        digest: digestOfDesign(DESIGN),
      });
    });
  });

  test("lists the designs of the runs of an item, by run", () => {
    const repository = createSqliteRunDesignRepository(db);
    repository.record(DESIGN);
    repository.record({ ...DESIGN, runId: "run-2", summary: "Second" });
    repository.record({ ...DESIGN, runId: "run-3", summary: "Other item" });

    expect(
      [...repository.listByWorkItem("item-1")].map(([runId, design]) => [
        runId,
        design.summary,
      ]),
    ).toEqual([
      ["run-1", "Add a search box"],
      ["run-2", "Second"],
    ]);
  });

  test("lists nothing for an item whose runs have no design", () => {
    expect(
      createSqliteRunDesignRepository(db).listByWorkItem("item-2").size,
    ).toBe(0);
  });

  describe("with a row that cannot be read", () => {
    beforeEach(() => {
      createSqliteRunDesignRepository(db).record(DESIGN);
      db.run(sql`UPDATE run_designs SET design = 'not json'`);
    });

    test("treats the row as no design", () => {
      const spy = spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(
          createSqliteRunDesignRepository(db).findByRun("run-1"),
        ).toBeUndefined();
      } finally {
        spy.mockRestore();
      }
    });

    test("leaves the row out of the list of the item", () => {
      const spy = spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(
          createSqliteRunDesignRepository(db).listByWorkItem("item-1").size,
        ).toBe(0);
      } finally {
        spy.mockRestore();
      }
    });

    test("writes the id of the run once, and not the text of the row", () => {
      const spy = spyOn(console, "error").mockImplementation(() => {});
      try {
        const repository = createSqliteRunDesignRepository(db);
        repository.findByRun("run-1");
        repository.findByRun("run-1");
        expect(spy.mock.calls).toEqual([
          ["Unreadable design record in run run-1"],
        ]);
      } finally {
        spy.mockRestore();
      }
    });

    test("refuses a new design for the run of the unreadable row", () => {
      const repository = createSqliteRunDesignRepository(db);

      expect(() => repository.record(DESIGN)).toThrow(
        "The run run-1 already has a design",
      );
    });
  });

  describe("with a row whose digest is not the digest of its text", () => {
    beforeEach(() => {
      createSqliteRunDesignRepository(db).record(DESIGN);
      db.run(sql`UPDATE run_designs SET digest = 'stale'`);
    });

    test("treats the row as no design", () => {
      const spy = spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(
          createSqliteRunDesignRepository(db).findByRun("run-1"),
        ).toBeUndefined();
      } finally {
        spy.mockRestore();
      }
    });

    test("leaves the row out of the list of the item", () => {
      const spy = spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(
          createSqliteRunDesignRepository(db).listByWorkItem("item-1").size,
        ).toBe(0);
      } finally {
        spy.mockRestore();
      }
    });

    test("writes the id of the run once", () => {
      const spy = spyOn(console, "error").mockImplementation(() => {});
      try {
        const repository = createSqliteRunDesignRepository(db);
        repository.findByRun("run-1");
        repository.findByRun("run-1");
        expect(spy.mock.calls).toEqual([
          ["Unreadable design record in run run-1"],
        ]);
      } finally {
        spy.mockRestore();
      }
    });
  });
});
