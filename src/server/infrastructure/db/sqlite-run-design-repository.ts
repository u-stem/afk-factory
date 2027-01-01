import { desc, eq, getTableColumns, or } from "drizzle-orm";

import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import { storedApprovalEntry } from "@/server/domain/approval-entry";
import {
  canonicalDesignText,
  type NewRunDesign,
  type RunDesign,
} from "@/server/domain/design";
import { currentOverview } from "@/server/domain/design-overview";
import { withAnswers, withoutAnswerMark } from "@/server/domain/gate-answers";
import { isCurrentRevisionOf } from "@/server/infrastructure/db/current-mockup-revision";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  runDesignMockups,
  runDesignOverviews,
  runDesigns,
  runMockupRevisions,
  runs,
} from "@/server/infrastructure/db/schema";
import {
  type MockupHead,
  readMockupHead,
} from "@/server/infrastructure/db/sqlite-design-mockup-repository";
import {
  parseStoredDesign,
  stringifyDesign,
} from "@/server/infrastructure/design-format";
import { parseStoredOverview } from "@/server/infrastructure/design-overview-format";
import { parseStoredAnswers } from "@/server/infrastructure/gate-answers-format";

type Row = typeof runDesigns.$inferSelect;

const { html: _html, ...MOCKUP_HEAD } = getTableColumns(runDesignMockups);
const { html: _revisedHtml, ...REVISION_HEAD } =
  getTableColumns(runMockupRevisions);

// 設計と、見本を選ぶのに要る行の列。HTML は読まない。
const DESIGN_ROWS = {
  design: runDesigns,
  mockup: MOCKUP_HEAD,
  revision: REVISION_HEAD,
  overview: runDesignOverviews.overview,
};

type DesignRows = {
  readonly design: Row;
  /** 最初の見本。 */
  readonly mockup: MockupHead | null;
  /** 今の見本である直し。 */
  readonly revision: (MockupHead & { readonly number: number }) | null;
  /** 要点の JSON 文字列。 */
  readonly overview: string | null;
};

/**
 * 設計の内容の指紋を取る。
 *
 * @param design 指紋を取る設計。
 * @returns 設計の文字列の SHA-256 を、16進で書いた64文字。
 */
export function digestOfDesign(
  design: Parameters<typeof canonicalDesignText>[0],
) {
  return new Bun.CryptoHasher("sha256")
    .update(canonicalDesignText(design))
    .digest("hex");
}

// 見本のある設計の指紋。見本の指紋もつなぐので、どちらが変わっても、別の値になる。見本がなければ、設計の指紋のままである。
function digestWithMockup(digest: string, mockupDigest: string | null): string {
  return mockupDigest === null
    ? digest
    : new Bun.CryptoHasher("sha256")
        .update(`${digest}\n${mockupDigest}`)
        .digest("hex");
}

/**
 * 設計を記録する。決まりは `RunDesignRepository.record` にある。反証の記録と同じトランザクションでも書けるよう、分けてある。
 *
 * @param db 接続か、トランザクション。
 * @param design 記録する設計。
 */
export function insertRunDesign(
  db: Pick<AppDatabase, "select" | "insert">,
  design: NewRunDesign,
): void {
  // 設計は、実行ごとに1件で、書き換えない。人が確かめた設計と、実装が読んだ設計が、ずれないようにするため。
  const existing = db
    .select({ runId: runDesigns.runId })
    .from(runDesigns)
    .where(eq(runDesigns.runId, design.runId))
    .get();
  if (existing !== undefined) {
    throw new Error(`The run ${design.runId} already has a design`);
  }
  db.insert(runDesigns)
    .values({
      runId: design.runId,
      design: stringifyDesign(design),
      digest: digestOfDesign(design),
      costUsd: design.costUsd,
      activeMs: design.activeMs,
      createdAt: design.createdAt,
    })
    .run();
}

/**
 * SQLite に保存する `RunDesignRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 実行ごとの設計の保存先。
 */
export function createSqliteRunDesignRepository(
  db: AppDatabase,
): RunDesignRepository {
  // 読み戻せない行は、実行の ID を覚え、1回だけ `console.error` に書く。読み直しのたびには書かない。
  const logged = new Set<string>();
  const currentRevision = isCurrentRevisionOf(db, runDesigns.runId);

  function reportUnreadable(runId: string): void {
    if (logged.has(runId)) return;
    logged.add(runId);
    // 行の中身は、エージェントが書いた文なので、記録しない。実行の ID だけを書く。
    console.error(`Unreadable design record in run ${runId}`);
  }

  function toDesign({
    design: row,
    mockup: first,
    revision,
    overview: storedOverview,
  }: DesignRows): RunDesign | undefined {
    const design = parseStoredDesign(row.design);
    const answers = parseStoredAnswers(row.approvedAnswers);
    // 人に見せる指紋は、見せる文の指紋でなければならない。文から計算し直した値と違う行は、読み戻せない行として扱う。
    // 答えを読み戻せないまま進むと、人が決めたことと違うものを作るので、同じに扱う。
    if (
      design === undefined ||
      answers === undefined ||
      digestOfDesign(design) !== row.digest
    ) {
      reportUnreadable(row.runId);
      return undefined;
    }
    // 直しを選んだら、読み戻せなくても、最初の見本には戻らない。
    const selected = revision ?? first;
    const mockup = selected === null ? undefined : readMockupHead(selected);
    // 要点は、設計の読み方の1つなので、読み戻せなければ、ないものとして、設計の全文を見せる。
    const overview = parseStoredOverview(storedOverview);
    const points = [...design.openQuestions, ...(mockup?.openPoints ?? [])].map(
      withoutAnswerMark,
    );
    return {
      ...design,
      openQuestions: withAnswers(points, answers),
      ...(answers.length === 0 ? {} : { answers }),
      ...(mockup === undefined
        ? {}
        : {
            mockup: mockup.summary,
            mockupVersion: revision?.number ?? 0,
          }),
      ...(overview === undefined
        ? {}
        : { overview: currentOverview(overview, points) }),
      runId: row.runId,
      digest: digestWithMockup(row.digest, mockup?.digest ?? null),
      costUsd: row.costUsd,
      activeMs: row.activeMs,
      createdAt: row.createdAt,
      approvedAt: row.approvedAt,
      approvedDigest: row.approvedDigest,
      approvedEntry: storedApprovalEntry(row.approvedEntry),
    };
  }

  return {
    record(design) {
      insertRunDesign(db, design);
    },

    findByRun(runId) {
      const row = db
        .select(DESIGN_ROWS)
        .from(runDesigns)
        .leftJoin(
          runDesignMockups,
          eq(runDesignMockups.runId, runDesigns.runId),
        )
        .leftJoin(runMockupRevisions, currentRevision)
        .leftJoin(
          runDesignOverviews,
          eq(runDesignOverviews.runId, runDesigns.runId),
        )
        .where(eq(runDesigns.runId, runId))
        .get();
      return row === undefined ? undefined : toDesign(row);
    },

    findLatestOfFlow(ownerRunId) {
      // 流れの実行は、作業のフォルダを持つ実行自身と、それを `continues_run_id` に持つ実行である。
      // 新しい実行の設計の行を先に取る。読み戻せなければ、古い設計には戻らない。
      // 新旧は、実行の回(`runs.attempt`)で決める。記録した時刻で決めると、時計が戻ったときに、古い設計が選ばれる。
      // 実行の回は、同じタスクの中で重ならない前提で読む。一意の索引はない。
      // 実行を足す側が、実行の数に1を足した値で、待たずに足す(`countByWorkItem` から足すまでに `await` を挟まない)。足すのは、1つのプロセスだけである。
      const row = db
        .select({
          ...DESIGN_ROWS,
          attempt: runs.attempt,
        })
        .from(runDesigns)
        .innerJoin(runs, eq(runs.id, runDesigns.runId))
        .leftJoin(
          runDesignMockups,
          eq(runDesignMockups.runId, runDesigns.runId),
        )
        .leftJoin(runMockupRevisions, currentRevision)
        .leftJoin(
          runDesignOverviews,
          eq(runDesignOverviews.runId, runDesigns.runId),
        )
        .where(or(eq(runs.id, ownerRunId), eq(runs.continuesRunId, ownerRunId)))
        .orderBy(desc(runs.attempt), desc(runDesigns.runId))
        .limit(1)
        .get();
      const design = row === undefined ? undefined : toDesign(row);
      return row === undefined || design === undefined
        ? undefined
        : { ...design, attempt: row.attempt };
    },

    listByWorkItem(workItemId) {
      const found = new Map<string, RunDesign>();
      const rows = db
        .select(DESIGN_ROWS)
        .from(runDesigns)
        .innerJoin(runs, eq(runs.id, runDesigns.runId))
        .leftJoin(
          runDesignMockups,
          eq(runDesignMockups.runId, runDesigns.runId),
        )
        .leftJoin(runMockupRevisions, currentRevision)
        .leftJoin(
          runDesignOverviews,
          eq(runDesignOverviews.runId, runDesigns.runId),
        )
        .where(eq(runs.workItemId, workItemId))
        .all();
      for (const row of rows) {
        const design = toDesign(row);
        if (design !== undefined) found.set(design.runId, design);
      }
      return found;
    },
  };
}
