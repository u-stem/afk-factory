import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { ClaimCheck } from "@/server/domain/pr-claim-check";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqlitePrClaimCheckRepository } from "@/server/infrastructure/db/sqlite-pr-claim-check-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const LATER = new Date("2026-12-01T01:00:00.000Z");

const FOUND: ClaimCheck = {
  outcome: "complete",
  examined: 3,
  claims: [{ quote: "bun run e2e", verdict: "unsupported", source: "rule" }],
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
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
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
      startedAt: CREATED_AT,
    });
  }
});

afterEach(() => {
  db.$client.close();
});

// 行の中身を、列ごとに書き換える。保存した値が壊れた行を作るため。
function corrupt(runId: string, column: string, value: string): void {
  db.run(
    sql.raw(
      `UPDATE pr_claim_checks SET ${column} = '${value}' WHERE run_id = '${runId}'`,
    ),
  );
}

describe("createSqlitePrClaimCheckRepository", () => {
  test("reads back a check with the claims that it found", () => {
    const repository = createSqlitePrClaimCheckRepository(db);
    repository.save("run-1", FOUND, CREATED_AT);

    expect(repository.find("run-1")).toEqual(FOUND);
  });

  test("reads back a check that found nothing", () => {
    const repository = createSqlitePrClaimCheckRepository(db);
    const none: ClaimCheck = { outcome: "complete", examined: 2, claims: [] };
    repository.save("run-1", none, CREATED_AT);

    expect(repository.find("run-1")).toEqual(none);
  });

  test("reads back a check with the claims of the judge, with their reasons", () => {
    const repository = createSqlitePrClaimCheckRepository(db);
    const judged: ClaimCheck = {
      outcome: "complete",
      examined: 1,
      claims: [
        {
          quote: "すべて通った",
          verdict: "contradicted",
          source: "judge",
          reason: "最後の結果は失敗",
        },
        { quote: "bun run e2e", verdict: "unsupported", source: "rule" },
      ],
    };
    repository.save("run-1", judged, CREATED_AT);

    expect(repository.find("run-1")).toEqual(judged);
  });

  test.each(["commands_only", "judge_only"] as const)(
    "reads back a check of the kind %s, with its reason and claims",
    (outcome) => {
      const repository = createSqlitePrClaimCheckRepository(db);
      const partial: ClaimCheck = {
        outcome,
        examined: 2,
        claims: [
          { quote: "bun run e2e", verdict: "unsupported", source: "rule" },
        ],
        reason: "time_cap",
      };
      repository.save("run-1", partial, CREATED_AT);

      expect(repository.find("run-1")).toEqual(partial);
    },
  );

  test("writes no reason for a check that was made in full", () => {
    createSqlitePrClaimCheckRepository(db).save("run-1", FOUND, CREATED_AT);

    expect(db.values(sql`SELECT reason FROM pr_claim_checks`)).toEqual([
      [null],
    ]);
  });

  test("reads back a check that was not made, with its reason", () => {
    const repository = createSqlitePrClaimCheckRepository(db);
    const failed: ClaimCheck = {
      outcome: "failed",
      examined: 4,
      reason: "log_incomplete",
    };
    repository.save("run-1", failed, CREATED_AT);

    expect(repository.find("run-1")).toEqual(failed);
  });

  test("returns nothing for a run without a check", () => {
    expect(
      createSqlitePrClaimCheckRepository(db).find("run-1"),
    ).toBeUndefined();
  });

  test("replaces the check of the same run", () => {
    const repository = createSqlitePrClaimCheckRepository(db);
    repository.save("run-1", FOUND, CREATED_AT);
    repository.save(
      "run-1",
      { outcome: "failed", examined: 1, reason: "error" },
      LATER,
    );

    expect(repository.find("run-1")).toEqual({
      outcome: "failed",
      examined: 1,
      reason: "error",
    });
  });

  test("keeps one row for the same run after it is replaced", () => {
    const repository = createSqlitePrClaimCheckRepository(db);
    repository.save("run-1", FOUND, CREATED_AT);
    repository.save("run-1", FOUND, LATER);

    expect(db.all(sql`SELECT run_id FROM pr_claim_checks`)).toHaveLength(1);
  });

  test("writes the time of the last save", () => {
    const repository = createSqlitePrClaimCheckRepository(db);
    repository.save("run-1", FOUND, CREATED_AT);
    repository.save("run-1", FOUND, LATER);

    expect(db.values(sql`SELECT created_at FROM pr_claim_checks`)).toEqual([
      [LATER.getTime()],
    ]);
  });

  test("keeps the checks of the other runs apart", () => {
    const repository = createSqlitePrClaimCheckRepository(db);
    repository.save("run-1", FOUND, CREATED_AT);

    expect(repository.find("run-2")).toBeUndefined();
  });

  test("removes the check of a run", () => {
    const repository = createSqlitePrClaimCheckRepository(db);
    repository.save("run-1", FOUND, CREATED_AT);
    repository.remove("run-1");

    expect(repository.find("run-1")).toBeUndefined();
  });

  test("does nothing when it removes a check that is not there", () => {
    expect(() =>
      createSqlitePrClaimCheckRepository(db).remove("run-1"),
    ).not.toThrow();
  });

  test("keeps the check of the other run when it removes one", () => {
    const repository = createSqlitePrClaimCheckRepository(db);
    repository.save("run-1", FOUND, CREATED_AT);
    repository.save("run-2", FOUND, CREATED_AT);
    repository.remove("run-1");

    expect(repository.find("run-2")).toEqual(FOUND);
  });

  test("refuses a check for a run that does not exist", () => {
    expect(() =>
      createSqlitePrClaimCheckRepository(db).save("run-9", FOUND, CREATED_AT),
    ).toThrow();
  });

  describe("a row that cannot be read back", () => {
    test.each([
      ["an unknown outcome", "outcome", "maybe"],
      ["claims that are not JSON", "claims", "not json"],
      ["claims in a wrong shape", "claims", '[{"quote":1}]'],
      ["claims that are not a list", "claims", "{}"],
    ])("reads %s as a check that was not made", (_case, column, value) => {
      const repository = createSqlitePrClaimCheckRepository(db);
      repository.save("run-1", FOUND, CREATED_AT);
      corrupt("run-1", column, value);
      const logged = spyOn(console, "error").mockImplementation(() => {});

      expect(repository.find("run-1")).toEqual({
        outcome: "failed",
        examined: 3,
        reason: "unreadable_record",
      });
      logged.mockRestore();
    });

    test("reads an unknown reason as a check that was not made", () => {
      const repository = createSqlitePrClaimCheckRepository(db);
      repository.save(
        "run-1",
        { outcome: "failed", examined: 1, reason: "error" },
        CREATED_AT,
      );
      corrupt("run-1", "reason", "mystery");
      const logged = spyOn(console, "error").mockImplementation(() => {});

      expect(repository.find("run-1")).toEqual({
        outcome: "failed",
        examined: 1,
        reason: "unreadable_record",
      });
      logged.mockRestore();
    });

    test("reads an old checked row as a check that was not made", () => {
      const repository = createSqlitePrClaimCheckRepository(db);
      repository.save("run-1", FOUND, CREATED_AT);
      corrupt("run-1", "outcome", "checked");
      const logged = spyOn(console, "error").mockImplementation(() => {});

      expect(repository.find("run-1")).toEqual({
        outcome: "failed",
        examined: 3,
        reason: "unreadable_record",
      });
      logged.mockRestore();
    });

    test("reads a partial row without a reason as a check that was not made", () => {
      const repository = createSqlitePrClaimCheckRepository(db);
      repository.save("run-1", FOUND, CREATED_AT);
      corrupt("run-1", "outcome", "commands_only");
      const logged = spyOn(console, "error").mockImplementation(() => {});

      expect(repository.find("run-1")).toEqual({
        outcome: "failed",
        examined: 3,
        reason: "unreadable_record",
      });
      logged.mockRestore();
    });

    test("reads a partial row with claims in a wrong shape as a check that was not made", () => {
      const repository = createSqlitePrClaimCheckRepository(db);
      repository.save(
        "run-1",
        {
          outcome: "commands_only",
          examined: 3,
          claims: [],
          reason: "time_cap",
        },
        CREATED_AT,
      );
      corrupt("run-1", "claims", "not json");
      const logged = spyOn(console, "error").mockImplementation(() => {});

      expect(repository.find("run-1")).toEqual({
        outcome: "failed",
        examined: 3,
        reason: "unreadable_record",
      });
      logged.mockRestore();
    });

    test("reads a judge claim without a reason as a check that was not made", () => {
      const repository = createSqlitePrClaimCheckRepository(db);
      repository.save("run-1", FOUND, CREATED_AT);
      corrupt(
        "run-1",
        "claims",
        '[{"quote":"a","verdict":"contradicted","source":"judge"}]',
      );
      const logged = spyOn(console, "error").mockImplementation(() => {});

      expect(repository.find("run-1")).toEqual({
        outcome: "failed",
        examined: 3,
        reason: "unreadable_record",
      });
      logged.mockRestore();
    });

    test("reads a complete row that holds a reason as a check that was not made", () => {
      const repository = createSqlitePrClaimCheckRepository(db);
      repository.save("run-1", FOUND, CREATED_AT);
      corrupt("run-1", "reason", "error");
      const logged = spyOn(console, "error").mockImplementation(() => {});

      expect(repository.find("run-1")).toEqual({
        outcome: "failed",
        examined: 3,
        reason: "unreadable_record",
      });
      logged.mockRestore();
    });

    test("writes the run of the row once to the log, not its content", () => {
      const repository = createSqlitePrClaimCheckRepository(db);
      repository.save("run-1", FOUND, CREATED_AT);
      corrupt("run-1", "claims", "not json");
      const logged = spyOn(console, "error").mockImplementation(() => {});
      repository.find("run-1");
      repository.find("run-1");

      expect(logged.mock.calls).toEqual([
        ["Unreadable pull request claim check in run run-1"],
      ]);
      logged.mockRestore();
    });
  });
});
