import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { z } from "zod";

import type { SecondarySessionRole } from "@/server/domain/run-session";
import {
  LIMITED_STAGES,
  type LimitedStage,
} from "@/server/domain/stage-limits";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  prClaimChecks,
  prePrReviewCoordinations,
  prePrReviewFixes,
  prePrReviewReaders,
  prePrReviews,
  runDesignMockups,
  runDesignRefutations,
  runDesigns,
  runRequirements,
  runs,
  runSessions,
} from "@/server/infrastructure/db/schema";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteStageUsageSource } from "@/server/infrastructure/db/sqlite-stage-usage-source";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-01T00:00:00.000Z");

type Spend = { readonly costUsd: number; readonly activeMs: number };

const bindings = z.array(z.union([z.string(), z.number()]));

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  createSqliteWorkItemRepository(db).add({
    id: "item",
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

const spend = (costUsd: number, activeMs = costUsd * 1000): Spend => ({
  costUsd,
  activeMs,
});

// 作業項目は1つだけで、実行の ID の順が、新しさの順である。
function addRun(id: string) {
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId: "item",
    attempt: 1,
    repository: "acme/web",
    branch: `feature/${id}`,
    startedAt: AT,
  });
}

function setStop(runId: string, limitStop: string) {
  db.update(runs).set({ limitStop }).where(eq(runs.id, runId)).run();
}

const stopAt = (stage: string, owner: string) =>
  JSON.stringify({ stage, limit: "budget", owner });

function addSession(runId: string, role: SecondarySessionRole, used: Spend) {
  db.insert(runSessions)
    .values({ runId, role, sessionId: null, settledCostUsd: 0, ...used })
    .run();
}

function addRequirements(runId: string, used: Spend) {
  db.insert(runRequirements)
    .values({ runId, requirements: "{}", digest: "", createdAt: AT, ...used })
    .run();
}

function addDesign(runId: string, used: Spend) {
  db.insert(runDesigns)
    .values({ runId, design: "{}", digest: "", createdAt: AT, ...used })
    .run();
}

function addRefutation(
  runId: string,
  draft: Spend,
  used: Spend,
  result: Partial<typeof runDesignRefutations.$inferInsert> = {},
) {
  db.insert(runDesignRefutations)
    .values({
      runId,
      state: "finished",
      draft: "{}",
      draftCostUsd: draft.costUsd,
      draftActiveMs: draft.activeMs,
      outcome: "refuted",
      createdAt: AT,
      ...used,
      ...result,
    })
    .run();
}

function addMockup(
  runId: string,
  used: Spend,
  outcome: string,
  reason: string | null,
) {
  db.insert(runDesignMockups)
    .values({ runId, outcome, reason, createdAt: AT, ...used })
    .run();
}

function addReview(
  runId: string,
  used: Spend,
  outcome = "reviewed",
  reason: string | null = null,
) {
  db.insert(prePrReviews)
    .values({
      runId,
      headSha: "head",
      outcome,
      reason,
      outsideReadCount: 0,
      createdAt: AT,
      ...used,
    })
    .run();
}

function addReader(
  runId: string,
  index: number,
  used: Spend,
  reason: string | null = null,
) {
  db.insert(prePrReviewReaders)
    .values({
      runId,
      headSha: "head",
      index,
      aspects: "impact",
      outcome: reason === null ? "finished" : "failed",
      reason,
      createdAt: AT,
      ...used,
    })
    .run();
}

function addFix(
  runId: string,
  headSha: string,
  used: Spend,
  reason: string | null = null,
) {
  db.insert(prePrReviewFixes)
    .values({
      runId,
      headSha,
      state: "finished",
      outcome: reason === null ? "fixed" : "not_fixed",
      reason,
      createdAt: AT,
      ...used,
    })
    .run();
}

function addClaimCheck(runId: string, used: Spend, reason: string | null) {
  addSession(runId, "claim_check", used);
  db.insert(prClaimChecks)
    .values({
      runId,
      outcome: reason === null ? "complete" : "commands_only",
      reason,
      commandCount: 0,
      claims: "[]",
      createdAt: AT,
    })
    .run();
}

const list = (stage: LimitedStage, limit = 20) =>
  createSqliteStageUsageSource(db).listRecent(stage, limit);

const record = (used: Spend, stoppedAtLimit = false) => ({
  ...used,
  stoppedAtLimit,
});

// 理由を持てる工程に、1件の記録を足す。
const REASONED: readonly (readonly [
  LimitedStage,
  (runId: string, reason: string | null) => void,
])[] = [
  [
    "refutation",
    (runId, reason) =>
      addRefutation(runId, spend(1), spend(2), {
        outcome: reason === null ? "refuted" : "failed",
        reason,
      }),
  ],
  [
    "refutationAnswer",
    (runId, answerStop) => {
      addRefutation(runId, spend(1), spend(1), { answerStop });
      addDesign(runId, spend(3));
    },
  ],
  [
    "mockup",
    (runId, reason) =>
      addMockup(runId, spend(2), reason === null ? "drawn" : "failed", reason),
  ],
  [
    "prePrReview",
    (runId, reason) =>
      addReview(
        runId,
        spend(2),
        reason === null ? "reviewed" : "failed",
        reason,
      ),
  ],
  [
    "prePrReviewTotal",
    (runId, reason) => {
      addReview(runId, spend(2));
      addReader(runId, 0, spend(1));
      addReader(runId, 1, spend(1), reason);
    },
  ],
  ["prePrFix", (runId, reason) => addFix(runId, "a", spend(2), reason)],
  ["claimCheck", (runId, reason) => addClaimCheck(runId, spend(2), reason)],
];

describe("the reasons that count as a stop at the limit of the stage", () => {
  const cases = REASONED.flatMap(([stage, add]) =>
    (
      [
        [null, false],
        ["budget_cap", true],
        ["time_cap", true],
        ["run_budget", false],
        ["run_time", false],
        ["run_limit", false],
      ] as const
    ).map(([reason, stopped]) => [stage, reason, stopped, add] as const),
  );

  test.each(cases)(
    "reads %s with the reason %s as %s",
    (stage, reason, stopped, add) => {
      addRun("run-1");
      add("run-1", reason);

      expect(list(stage)).toEqual([record(spend(2), stopped)]);
    },
  );
});

describe("the records of a stage", () => {
  const ADD: readonly (readonly [
    LimitedStage,
    (runId: string, used: Spend) => void,
  ])[] = [
    ["requirements", addRequirements],
    ["design", addDesign],
    ["refutation", (runId, used) => addRefutation(runId, spend(1), used, {})],
    [
      "refutationAnswer",
      (runId, used) => {
        addRefutation(runId, spend(1), spend(1));
        addDesign(runId, spend(1 + used.costUsd, 1000 + used.activeMs));
      },
    ],
    ["mockup", (runId, used) => addMockup(runId, used, "drawn", null)],
    ["prePrReview", addReview],
    [
      "prePrReviewTotal",
      (runId, used) => {
        addReview(runId, used);
        addReader(runId, 1, used);
      },
    ],
    ["prePrFix", (runId, used) => addFix(runId, "a", used)],
    ["claimCheck", (runId, used) => addClaimCheck(runId, used, null)],
  ];

  test.each(ADD)("are empty without a run (%s)", (stage) => {
    expect(list(stage)).toEqual([]);
  });

  test.each(ADD)(
    "are the newest ones, without those that used nothing (%s)",
    (stage, add) => {
      const used = [spend(1), spend(2), spend(0, 500), spend(0), spend(4)];
      for (const [index, one] of used.entries()) {
        addRun(`run-${index}`);
        add(`run-${index}`, one);
      }

      expect(list(stage, 3)).toEqual([
        record(spend(4)),
        record(spend(0, 500)),
        record(spend(2)),
      ]);
    },
  );
});

describe.each(["requirements", "design"] as const)(
  "the runs that failed at a limit while writing the %s",
  (stage) => {
    const add = stage === "requirements" ? addRequirements : addDesign;
    const other = stage === "requirements" ? "design" : "requirements";

    test("are read between the written documents, newest first", () => {
      addRun("run-1");
      add("run-1", spend(1));
      addRun("run-2");
      addSession("run-2", stage, spend(5));
      addRun("run-3");
      add("run-3", spend(3));
      setStop("run-2", stopAt(stage, "stage"));

      expect(list(stage, 2)).toEqual([
        record(spend(3)),
        record(spend(5), true),
      ]);
    });

    test.each([
      ["the limit of the run", stopAt(stage, "run")],
      ["an unknown owner", stopAt(stage, "someone")],
    ])("do not count as a stop of the stage at %s", (_case, limitStop) => {
      addRun("run-1");
      addSession("run-1", stage, spend(5));
      setStop("run-1", limitStop);

      expect(list(stage)).toEqual([record(spend(5))]);
    });

    test.each([
      ["the stop belongs to the other document", stopAt(other, "stage"), 5],
      ["the stored stop is broken", "{", 5],
      ["the stage used nothing", stopAt(stage, "stage"), 0],
    ])("are left out when %s", (_case, limitStop, costUsd) => {
      addRun("run-1");
      addSession("run-1", stage, spend(costUsd));
      setStop("run-1", limitStop);

      expect(list(stage)).toEqual([]);
    });
  },
);

// 工程の実績を読む間に流れた問い合わせの、実行計画の行。引数の値で計画が変わるので、流れたままの SQL と引数で調べる。
function plansOf(stage: LimitedStage): readonly string[] {
  const queries: { sql: string; params: unknown[] }[] = [];
  const logged = drizzle({
    client: db.$client,
    logger: {
      logQuery: (query, params) => queries.push({ sql: query, params }),
    },
  });
  createSqliteStageUsageSource(logged).listRecent(stage, 20);
  return queries.flatMap((query) =>
    db.$client
      .query(`EXPLAIN QUERY PLAN ${query.sql}`)
      .all(...bindings.parse(query.params))
      .map((row) => JSON.stringify(row)),
  );
}

describe("the search for the runs that failed at a limit", () => {
  test.each(["requirements", "design"] as const)(
    "reads only the runs that hold a stop (%s)",
    (stage) => {
      const plans = plansOf(stage);

      expect(plans.some((row) => row.includes("runs_limit_stop_idx"))).toBe(
        true,
      );
    },
  );
});

// 起動の表は、1つの実行に何行もあり、どの表よりも速く増える。
test.each(LIMITED_STAGES)(
  "the search for the records of %s never scans the sessions",
  (stage) => {
    expect(
      plansOf(stage).filter((row) => row.includes("SCAN run_sessions")),
    ).toEqual([]);
  },
);

describe("what a record of a stage holds", () => {
  test("the design leaves out the answer to the refutation", () => {
    addRun("run-1");
    addRefutation("run-1", spend(3), spend(1));
    addDesign("run-1", spend(4));

    expect(list("design")).toEqual([record(spend(3))]);
  });

  test("a refutation without an answer is no record of the answer", () => {
    addRun("run-1");
    addRefutation("run-1", spend(3), spend(1));
    addDesign("run-1", spend(3));

    expect(list("refutationAnswer")).toEqual([]);
  });

  test("a mockup that the agent did not need is not a stop, whatever it wrote", () => {
    addRun("run-1");
    addMockup("run-1", spend(1), "not_needed", "budget_cap");

    expect(list("mockup")).toEqual([record(spend(1))]);
  });

  test("a review by several readers counts only its first reader for one reader", () => {
    addRun("run-1");
    addReview("run-1", spend(4));
    addReader("run-1", 0, spend(1));
    addReader("run-1", 1, spend(3));

    expect(list("prePrReview")).toEqual([record(spend(1))]);
  });

  test("a review by one reader is no record of the whole", () => {
    addRun("run-1");
    addReview("run-1", spend(1));
    addReader("run-1", 0, spend(1));
    addReader("run-1", 1, spend(0));

    expect(list("prePrReviewTotal")).toEqual([]);
  });

  test("a coordinator that hit the limit is a stop of the whole", () => {
    addRun("run-1");
    addReview("run-1", spend(4));
    addReader("run-1", 0, spend(1));
    addReader("run-1", 1, spend(2));
    db.insert(prePrReviewCoordinations)
      .values({
        runId: "run-1",
        headSha: "head",
        outcome: "failed",
        reason: "time_cap",
        ...spend(1),
      })
      .run();

    expect(list("prePrReviewTotal")).toEqual([record(spend(4), true)]);
  });

  test("the fixes of one run are one record", () => {
    addRun("run-1");
    addFix("run-1", "a", spend(1));
    addFix("run-1", "b", spend(2), "budget_cap");

    expect(list("prePrFix")).toEqual([record(spend(3), true)]);
  });
});
