import { eq } from "drizzle-orm";

import type { RunRecordingRepository } from "@/server/application/ports/run-recording-repository";
import {
  isRecordingReason,
  type RunRecording,
} from "@/server/domain/recording";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runRecordings, runs } from "@/server/infrastructure/db/schema";

type Row = typeof runRecordings.$inferSelect;

// 保存した行から、記録を読み戻す。
// 読み戻せない行(値を知らない、結果と理由の組が合わない)は、録れなかった記録(`unreadable_record`)にする。PR を作る流れを、止めないため。
function readRecording(row: Row): RunRecording {
  const { runId, headSha, createdAt } = row;
  const base = { runId, headSha, createdAt };
  if (row.state === "started") return { ...base, state: "started" };
  const finished = {
    ...base,
    state: "finished",
    ...(row.needsRestore ? { needsRestore: true } : {}),
  } as const;
  if (row.state === "finished") {
    if (row.outcome === "recorded" && row.reason === null) {
      return { ...finished, outcome: "recorded", reason: null };
    }
    if (row.outcome === "not_recorded" && isRecordingReason(row.reason)) {
      return { ...finished, outcome: "not_recorded", reason: row.reason };
    }
  }
  console.error(`Unreadable recording record in run ${runId}`);
  return {
    ...finished,
    outcome: "not_recorded",
    reason: "unreadable_record",
  };
}

/**
 * SQLite に保存する `RunRecordingRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 録画の記録の保存先。
 */
export function createSqliteRunRecordingRepository(
  db: AppDatabase,
): RunRecordingRepository {
  return {
    save(recording) {
      const finished = recording.state === "finished" ? recording : undefined;
      const values = {
        headSha: recording.headSha,
        state: recording.state,
        outcome: finished?.outcome ?? null,
        reason: finished?.reason ?? null,
        needsRestore: finished?.needsRestore ?? false,
        createdAt: recording.createdAt,
      };
      db.insert(runRecordings)
        .values({ runId: recording.runId, ...values })
        .onConflictDoUpdate({ target: runRecordings.runId, set: values })
        .run();
    },

    remove(runId) {
      db.delete(runRecordings).where(eq(runRecordings.runId, runId)).run();
    },

    findByRun(runId) {
      const row = db
        .select()
        .from(runRecordings)
        .where(eq(runRecordings.runId, runId))
        .get();
      return row === undefined ? undefined : readRecording(row);
    },

    listByWorkItem(workItemId) {
      const rows = db
        .select({ recording: runRecordings })
        .from(runRecordings)
        .innerJoin(runs, eq(runs.id, runRecordings.runId))
        .where(eq(runs.workItemId, workItemId))
        .all();
      return new Map(
        rows.map(({ recording }) => [
          recording.runId,
          readRecording(recording),
        ]),
      );
    },
  };
}
