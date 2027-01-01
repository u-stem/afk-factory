import { desc, eq, or } from "drizzle-orm";

import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import { storedDecisionEntry } from "@/server/domain/decision-entry";
import { withAnswers } from "@/server/domain/gate-answers";
import {
  canonicalRequirementsText,
  type RunRequirements,
} from "@/server/domain/requirements";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runRequirements, runs } from "@/server/infrastructure/db/schema";
import { parseStoredAnswers } from "@/server/infrastructure/gate-answers-format";
import {
  parseStoredRequirements,
  stringifyRequirements,
} from "@/server/infrastructure/requirements-format";

type Row = typeof runRequirements.$inferSelect;

/**
 * 要件の内容の指紋を取る。
 *
 * @param requirements 指紋を取る要件。
 * @returns 要件の文字列の SHA-256 を、16進で書いた64文字。
 */
export function digestOfRequirements(
  requirements: Parameters<typeof canonicalRequirementsText>[0],
) {
  return new Bun.CryptoHasher("sha256")
    .update(canonicalRequirementsText(requirements))
    .digest("hex");
}

/**
 * SQLite に保存する `RunRequirementsRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 実行ごとの要件の保存先。
 */
export function createSqliteRunRequirementsRepository(
  db: AppDatabase,
): RunRequirementsRepository {
  // 読み戻せない行は、実行の ID を覚え、1回だけ `console.error` に書く。読み直しのたびには書かない。
  const logged = new Set<string>();

  function toRunRequirements(row: Row): RunRequirements | undefined {
    const requirements = parseStoredRequirements(row.requirements);
    const answers = parseStoredAnswers(row.approvedAnswers);
    // 人に見せる指紋は、見せる文の指紋でなければならない。文から計算し直した値と違う行は、読み戻せない行として扱う。
    if (
      requirements === undefined ||
      // 答えを読み戻せないまま進むと、人が決めたことと違うものを作るので、文を読み戻せないときと同じに扱う。
      answers === undefined ||
      digestOfRequirements(requirements) !== row.digest
    ) {
      if (!logged.has(row.runId)) {
        logged.add(row.runId);
        // 行の中身は、エージェントが書いた文なので、記録しない。実行の ID だけを書く。
        console.error(`Unreadable requirements record in run ${row.runId}`);
      }
      return undefined;
    }
    return {
      ...requirements,
      openQuestions: withAnswers(requirements.openQuestions, answers),
      runId: row.runId,
      digest: row.digest,
      costUsd: row.costUsd,
      activeMs: row.activeMs,
      createdAt: row.createdAt,
      approvedAt: row.approvedAt,
      approvedDigest: row.approvedDigest,
      approvedEntry: storedDecisionEntry(row.approvedEntry),
    };
  }

  return {
    record(input) {
      // 要件は、実行ごとに1件で、書き換えない。人が確かめた要件と、実装が読んだ要件が、ずれないようにするため。
      const existing = db
        .select({ runId: runRequirements.runId })
        .from(runRequirements)
        .where(eq(runRequirements.runId, input.runId))
        .get();
      if (existing !== undefined) {
        throw new Error(`The run ${input.runId} already has requirements`);
      }
      db.insert(runRequirements)
        .values({
          runId: input.runId,
          requirements: stringifyRequirements(input),
          digest: digestOfRequirements(input),
          costUsd: input.costUsd,
          activeMs: input.activeMs,
          createdAt: input.createdAt,
        })
        .run();
    },

    findByRun(runId) {
      const row = db
        .select()
        .from(runRequirements)
        .where(eq(runRequirements.runId, runId))
        .get();
      return row === undefined ? undefined : toRunRequirements(row);
    },

    findLatestOfFlow(ownerRunId) {
      // 流れの実行は、作業のフォルダを持つ実行自身と、それを `continues_run_id` に持つ実行である。
      // 新しい実行の要件の行を先に取る。読み戻せなければ、古い要件には戻らない。
      // 新旧は、実行の回(`runs.attempt`)で決める。記録した時刻で決めると、時計が戻ったときに、古い要件が選ばれる。
      // 実行の回は、同じタスクの中で重ならない前提で読む。一意の索引はない。
      // 実行を足す側が、実行の数に1を足した値で、待たずに足す(`countByWorkItem` から足すまでに `await` を挟まない)。足すのは、1つのプロセスだけである。
      const row = db
        .select({ requirements: runRequirements, attempt: runs.attempt })
        .from(runRequirements)
        .innerJoin(runs, eq(runs.id, runRequirements.runId))
        .where(or(eq(runs.id, ownerRunId), eq(runs.continuesRunId, ownerRunId)))
        .orderBy(desc(runs.attempt), desc(runRequirements.runId))
        .limit(1)
        .get();
      const requirements =
        row === undefined ? undefined : toRunRequirements(row.requirements);
      return row === undefined || requirements === undefined
        ? undefined
        : { ...requirements, attempt: row.attempt };
    },

    listByWorkItem(workItemId) {
      const found = new Map<string, RunRequirements>();
      const rows = db
        .select({ requirements: runRequirements })
        .from(runRequirements)
        .innerJoin(runs, eq(runs.id, runRequirements.runId))
        .where(eq(runs.workItemId, workItemId))
        .all();
      for (const { requirements: row } of rows) {
        const requirements = toRunRequirements(row);
        if (requirements !== undefined) found.set(row.runId, requirements);
      }
      return found;
    },
  };
}
