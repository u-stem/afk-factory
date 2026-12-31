import { and, asc, eq, getTableColumns, isNull, max } from "drizzle-orm";
import { z } from "zod";

import type { MockupRevisionRepository } from "@/server/application/ports/mockup-revision-repository";
import { isMockupSkipReason } from "@/server/domain/design-mockup";
import {
  isMockupRevisionFailureReason,
  type MockupPlace,
  type MockupRevision,
  type MockupRevisionRequest,
} from "@/server/domain/mockup-revision";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runMockupRevisions, runs } from "@/server/infrastructure/db/schema";
import {
  drawnColumns,
  parseStored,
  readMockupHead,
  refuseApprovedDesign,
} from "@/server/infrastructure/db/sqlite-design-mockup-repository";

type Row = Omit<typeof runMockupRevisions.$inferSelect, "html">;

const { html: _html, ...COLUMNS } = getTableColumns(runMockupRevisions);

const placesSchema: z.ZodType<readonly MockupPlace[]> = z.array(
  z.object({
    number: z.int().positive(),
    label: z.string(),
    heading: z.string().nullable(),
    tag: z.string(),
    nth: z.int().positive(),
    html: z.string(),
  }),
);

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

function toRevision(row: Row): MockupRevision {
  return {
    runId: row.runId,
    number: row.number,
    note: row.note,
    places: parseStored(placesSchema, row.places) ?? null,
    result: readResult(row),
    costUsd: row.costUsd,
    activeMs: row.activeMs,
    requestedAt: row.requestedAt,
    finishedAt: row.finishedAt,
  };
}

/**
 * 頼まれた直しを足す。実行の一時停止の書き込みと、同じトランザクションで書けるよう、分けてある。
 *
 * 設計を承認してあるか、終えていない直しがあれば、実行の ID を添えた例外を投げ、何も書かない。
 * 番号を読んでから足すまでに、別の書き込みが入らないよう、IMMEDIATE で始めたトランザクションの中で呼ぶ。
 *
 * @param db 接続か、トランザクション。
 * @param request 頼まれた直し。
 * @returns 付けた番号。実行ごとに、1から数える。
 */
export function insertMockupRevision(
  db: Pick<AppDatabase, "select" | "insert">,
  { runId, note, places, requestedAt }: MockupRevisionRequest,
): number {
  refuseApprovedDesign(db, runId);
  const ofRun = eq(runMockupRevisions.runId, runId);
  if (hasOpenRevision(db, runId)) {
    throw new Error(`The run ${runId} already has an open mockup revision`);
  }
  const last = db
    .select({ number: max(runMockupRevisions.number) })
    .from(runMockupRevisions)
    .where(ofRun)
    .get();
  const number = (last?.number ?? 0) + 1;
  db.insert(runMockupRevisions)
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
}

/**
 * 実行に、終えていない直しがあるかを答える。
 *
 * @param db 接続か、トランザクション。
 * @param runId 実行の ID。
 */
export function hasOpenRevision(
  db: Pick<AppDatabase, "select">,
  runId: string,
): boolean {
  return (
    db
      .select({ number: runMockupRevisions.number })
      .from(runMockupRevisions)
      .where(
        and(
          eq(runMockupRevisions.runId, runId),
          isNull(runMockupRevisions.outcome),
        ),
      )
      .get() !== undefined
  );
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
        .map(toRevision);
    },

    listByWorkItem(workItemId) {
      const rows = db
        .select(COLUMNS)
        .from(runMockupRevisions)
        .innerJoin(runs, eq(runs.id, runMockupRevisions.runId))
        .where(eq(runs.workItemId, workItemId))
        .orderBy(asc(runMockupRevisions.number))
        .all();
      return Map.groupBy(rows.map(toRevision), ({ runId }) => runId);
    },
  };
}
