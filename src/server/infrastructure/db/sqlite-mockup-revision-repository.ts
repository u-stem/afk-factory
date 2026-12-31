import { and, asc, eq, getTableColumns, isNull, max } from "drizzle-orm";
import { z } from "zod";

import type { MockupRevisionRepository } from "@/server/application/ports/mockup-revision-repository";
import { isMockupSkipReason } from "@/server/domain/design-mockup";
import {
  isMockupRevisionFailureReason,
  type MockupRevision,
} from "@/server/domain/mockup-revision";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runMockupRevisions } from "@/server/infrastructure/db/schema";
import {
  drawnColumns,
  parseStored,
  readMockupHead,
  refuseApprovedDesign,
} from "@/server/infrastructure/db/sqlite-design-mockup-repository";

type Row = Omit<typeof runMockupRevisions.$inferSelect, "html">;

const { html: _html, ...COLUMNS } = getTableColumns(runMockupRevisions);

const placesSchema = z.array(z.int().nonnegative());

function readResult(row: Row): MockupRevision["result"] {
  const { outcome, reason } = row;
  if (outcome === null) return null;
  if (outcome === "declined" && reason !== null) return { outcome, reason };
  if (outcome === "failed" && isMockupRevisionFailureReason(reason)) {
    return { outcome, reason };
  }
  if (outcome === "skipped" && isMockupSkipReason(reason)) {
    return { outcome, reason };
  }
  const { summary } = readMockupHead(row);
  return summary.outcome === "drawn"
    ? summary
    : { outcome: "failed", reason: "unreadable_record" };
}

/**
 * SQLite に保存する `MockupRevisionRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 画面のモックアップの直しの保存先。
 */
export function createSqliteMockupRevisionRepository(
  db: AppDatabase,
): MockupRevisionRepository {
  return {
    request({ runId, note, places, requestedAt }) {
      // 番号を読んでから足すまでに、別の書き込みが入らないよう、IMMEDIATE で始める。
      return db.transaction(
        (tx) => {
          refuseApprovedDesign(tx, runId);
          const ofRun = eq(runMockupRevisions.runId, runId);
          const open = tx
            .select({ number: runMockupRevisions.number })
            .from(runMockupRevisions)
            .where(and(ofRun, isNull(runMockupRevisions.outcome)))
            .get();
          if (open !== undefined) {
            throw new Error(
              `The run ${runId} already has an open mockup revision`,
            );
          }
          const last = tx
            .select({ number: max(runMockupRevisions.number) })
            .from(runMockupRevisions)
            .where(ofRun)
            .get();
          const number = (last?.number ?? 0) + 1;
          tx.insert(runMockupRevisions)
            .values({
              runId,
              number,
              note,
              places: JSON.stringify(places),
              costUsd: 0,
              activeMs: 0,
              requestedAt,
            })
            .run();
          return number;
        },
        { behavior: "immediate" },
      );
    },

    finish(revision) {
      const { runId, number, outcome, reason, costUsd, activeMs, finishedAt } =
        revision;
      db.transaction(
        (tx) => {
          refuseApprovedDesign(tx, runId);
          const written = tx
            .update(runMockupRevisions)
            .set({
              outcome,
              reason,
              costUsd,
              activeMs,
              finishedAt,
              ...(revision.outcome === "drawn" ? drawnColumns(revision) : {}),
            })
            .where(
              and(
                eq(runMockupRevisions.runId, runId),
                eq(runMockupRevisions.number, number),
                isNull(runMockupRevisions.outcome),
              ),
            )
            .returning({ number: runMockupRevisions.number })
            .all();
          if (written.length === 0) {
            throw new Error(
              `The run ${runId} has no open mockup revision ${number}`,
            );
          }
        },
        { behavior: "immediate" },
      );
    },

    listByRun(runId) {
      return db
        .select(COLUMNS)
        .from(runMockupRevisions)
        .where(eq(runMockupRevisions.runId, runId))
        .orderBy(asc(runMockupRevisions.number))
        .all()
        .map((row) => ({
          runId: row.runId,
          number: row.number,
          note: row.note,
          places: parseStored(placesSchema, row.places) ?? null,
          result: readResult(row),
          costUsd: row.costUsd,
          activeMs: row.activeMs,
          requestedAt: row.requestedAt,
          finishedAt: row.finishedAt,
        }));
    },
  };
}
