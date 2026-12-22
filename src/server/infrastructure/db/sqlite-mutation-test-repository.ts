import { and, asc, eq, sql } from "drizzle-orm";

import type { MutationTestRepository } from "@/server/application/ports/mutation-test-repository";
import {
  isMutationTestReason,
  type MutationTest,
} from "@/server/domain/mutation-test";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runMutationTests } from "@/server/infrastructure/db/schema";

type Row = typeof runMutationTests.$inferSelect;

// 保存した行から、記録を読み戻す。
// 読み戻せない行(値を知らない、結果と理由と数の組が合わない)は、結果のない記録(`unreadable_record`)にする。ほかの記録と、PR を作る流れを、読めなくしないため。
function readMutationTest(row: Row): MutationTest {
  const { runId, headSha, createdAt, mutantCount, handedCount } = row;
  const base = { runId, headSha, createdAt };
  if (row.state === "started") return { ...base, state: "started" };
  if (
    row.state === "finished" &&
    row.outcome === "reported" &&
    row.reason === null &&
    mutantCount !== null &&
    handedCount !== null
  ) {
    return {
      ...base,
      state: "finished",
      outcome: "reported",
      reason: null,
      mutantCount,
      handedCount,
    };
  }
  const known =
    row.state === "finished" &&
    row.outcome === "no_result" &&
    isMutationTestReason(row.reason)
      ? row.reason
      : undefined;
  if (known === undefined) {
    console.error(`Unreadable mutation test record in run ${runId}`);
  }
  return {
    ...base,
    state: "finished",
    outcome: "no_result",
    reason: known ?? "unreadable_record",
    mutantCount: null,
    handedCount: null,
  };
}

/**
 * SQLite に保存する `MutationTestRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns ミューテーションテストの記録の保存先。
 */
export function createSqliteMutationTestRepository(
  db: AppDatabase,
): MutationTestRepository {
  return {
    save(test) {
      const finished = test.state === "finished" ? test : undefined;
      const values = {
        state: test.state,
        outcome: finished?.outcome ?? null,
        reason: finished?.reason ?? null,
        mutantCount: finished?.mutantCount ?? null,
        handedCount: finished?.handedCount ?? null,
        createdAt: test.createdAt,
      };
      db.insert(runMutationTests)
        .values({ runId: test.runId, headSha: test.headSha, ...values })
        .onConflictDoUpdate({
          target: [runMutationTests.runId, runMutationTests.headSha],
          set: values,
        })
        .run();
    },

    dropStarted(runId, headSha) {
      db.delete(runMutationTests)
        .where(
          and(
            eq(runMutationTests.runId, runId),
            eq(runMutationTests.headSha, headSha),
            eq(runMutationTests.state, "started"),
          ),
        )
        .run();
    },

    listByRun(runId) {
      return db
        .select()
        .from(runMutationTests)
        .where(eq(runMutationTests.runId, runId))
        .orderBy(
          asc(runMutationTests.createdAt),
          sql`${runMutationTests}.rowid`,
        )
        .all()
        .map(readMutationTest);
    },
  };
}
