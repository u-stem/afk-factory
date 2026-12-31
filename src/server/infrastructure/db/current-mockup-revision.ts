import { and, type Column, eq, max } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runMockupRevisions } from "@/server/infrastructure/db/schema";

const drawnRevisions = alias(runMockupRevisions, "drawn_revisions");

/**
 * 今の見本である直しの行を選ぶ条件。直した(`drawn`)行のうち、番号が最も大きい行である。1行も当たらなければ、最初の見本が、今の見本である。
 *
 * 見本の読み出しと設計の読み出しが、どちらもこの条件を使う。承認する指紋と、見せる見本が、別の行を指さないためである。
 * 選んだ行の中身が壊れていても、前の行には戻らない。
 *
 * @param db `openDatabase` で開いた接続。
 * @param runId 実行の ID か、それを持つ列。
 * @returns `run_mockup_revisions` への条件。
 */
export function isCurrentRevisionOf(db: AppDatabase, runId: string | Column) {
  return and(
    eq(runMockupRevisions.runId, runId),
    eq(
      runMockupRevisions.number,
      db
        .select({ number: max(drawnRevisions.number) })
        .from(drawnRevisions)
        .where(
          and(
            eq(drawnRevisions.runId, runId),
            eq(drawnRevisions.outcome, "drawn"),
          ),
        ),
    ),
  );
}
