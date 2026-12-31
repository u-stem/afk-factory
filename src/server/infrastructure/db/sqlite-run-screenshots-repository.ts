import { eq } from "drizzle-orm";
import { z } from "zod";

import type { RunScreenshotsRepository } from "@/server/application/ports/run-screenshots-repository";
import {
  isScreenshotReason,
  type RunScreenshots,
  type ScreenshotResult,
} from "@/server/domain/screenshots";
import { parseJsonColumn } from "@/server/infrastructure/db/json-column";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runScreenshots } from "@/server/infrastructure/db/schema";

type Row = typeof runScreenshots.$inferSelect;

// 画像を残した行だけが持つので、1つ以上ある。
const screensSchema = z
  .array(z.object({ name: z.string(), wide: z.boolean(), narrow: z.boolean() }))
  .min(1);

// 終えた行の結果を読む。値を知らないか、組が合わなければ undefined。
function readResult(row: Row): ScreenshotResult | undefined {
  const { outcome, reason } = row;
  if (outcome === "not_captured") {
    return isScreenshotReason(reason) && row.screens === null
      ? { outcome, reason, screens: null }
      : undefined;
  }
  const screens = screensSchema.safeParse(parseJsonColumn(row.screens)).data;
  if (screens === undefined) return undefined;
  if (outcome === "captured" && reason === null) {
    return { outcome, reason, screens };
  }
  return outcome === "partial" && isScreenshotReason(reason)
    ? { outcome, reason, screens }
    : undefined;
}

// 保存した行から、記録を読み戻す。
// 読み戻せない行は、撮れなかった記録(`unreadable_record`)にする。PR を作る流れを、止めないため。
function readScreenshots(row: Row): RunScreenshots {
  const { runId, headSha, mockupRunId, mockupApproved, createdAt } = row;
  const base = { runId, headSha, mockupRunId, mockupApproved, createdAt };
  if (row.state === "started") return { ...base, state: "started" };
  const finished = {
    ...base,
    state: "finished",
    ...(row.needsRestore ? { needsRestore: true } : {}),
  } as const;
  const result = row.state === "finished" ? readResult(row) : undefined;
  if (result !== undefined) return { ...finished, ...result };
  console.error(`Unreadable screenshots record in run ${runId}`);
  return {
    ...finished,
    outcome: "not_captured",
    reason: "unreadable_record",
    screens: null,
  };
}

/**
 * SQLite に保存する `RunScreenshotsRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 画面の撮影の記録の保存先。
 */
export function createSqliteRunScreenshotsRepository(
  db: AppDatabase,
): RunScreenshotsRepository {
  return {
    save(screenshots) {
      const finished =
        screenshots.state === "finished" ? screenshots : undefined;
      const screens = finished?.screens ?? null;
      const values = {
        headSha: screenshots.headSha,
        state: screenshots.state,
        outcome: finished?.outcome ?? null,
        reason: finished?.reason ?? null,
        mockupRunId: screenshots.mockupRunId,
        mockupApproved: screenshots.mockupApproved,
        screens: screens === null ? null : JSON.stringify(screens),
        needsRestore: finished?.needsRestore ?? false,
        createdAt: screenshots.createdAt,
      };
      db.insert(runScreenshots)
        .values({ runId: screenshots.runId, ...values })
        .onConflictDoUpdate({ target: runScreenshots.runId, set: values })
        .run();
    },

    remove(runId) {
      db.delete(runScreenshots).where(eq(runScreenshots.runId, runId)).run();
    },

    findByRun(runId) {
      const row = db
        .select()
        .from(runScreenshots)
        .where(eq(runScreenshots.runId, runId))
        .get();
      return row === undefined ? undefined : readScreenshots(row);
    },
  };
}
