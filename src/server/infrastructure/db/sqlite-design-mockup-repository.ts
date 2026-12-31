import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";

import type { DesignMockupRepository } from "@/server/application/ports/design-mockup-repository";
import {
  canonicalMockupText,
  type DesignMockup,
  type DrawnMockup,
  isMockupFailureReason,
  isMockupSkipReason,
  type MockupSummary,
} from "@/server/domain/design-mockup";
import { isCurrentRevisionOf } from "@/server/infrastructure/db/current-mockup-revision";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  runDesignMockups,
  runDesigns,
  runMockupRevisions,
} from "@/server/infrastructure/db/schema";

type Row = typeof runDesignMockups.$inferSelect;

/** 設計の読み出しに使う、見本の行の欄。最初の見本と直しの、どちらの行も持つ。HTML は、一覧を読むたびに運ばないので、含まない。 */
export type MockupHead = Pick<Row, "reason" | "openPoints" | "digest"> & {
  /** 終えていない直しだけが NULL で、作った見本としては読まない。 */
  readonly outcome: string | null;
};

const UNREADABLE = { outcome: "failed", reason: "unreadable_record" } as const;

const openPointsSchema = z.array(z.string());

/** 見本の行の、HTML を除いた読み取り結果。`digest` は、作った見本だけが持つ。 */
type ReadHead = {
  readonly summary: MockupSummary;
  readonly openPoints: readonly string[];
  readonly digest: string | null;
};

/**
 * 列に保存した JSON を、形を確かめて読み戻す。
 *
 * @param schema 列の形。
 * @param text 列の値。
 * @returns 読み戻した値。JSON でないか、形が合わなければ undefined。
 */
export function parseStored<T>(
  schema: z.ZodType<T>,
  text: string | null,
): T | undefined {
  try {
    return schema.safeParse(JSON.parse(text ?? "null")).data;
  } catch {
    return undefined;
  }
}

/**
 * 見本の行を、HTML を読まずに読み戻す。設計の読み出しが使う。
 *
 * 値を知らないか、組が合わない行は、作れなかった記録(`unreadable_record`)にする。設計まで読めなくしないためである。
 *
 * @param row 見本の行。
 * @returns 見本の結果と、設計に合わせる決まっていない点と指紋。
 */
export function readMockupHead(row: MockupHead): ReadHead {
  const { outcome, reason, digest } = row;
  const without = (summary: MockupSummary): ReadHead => ({
    summary,
    openPoints: [],
    digest: null,
  });
  if (outcome === "not_needed" && reason !== null) {
    return without({ outcome, reason });
  }
  if (outcome === "failed" && isMockupFailureReason(reason)) {
    return without({ outcome, reason });
  }
  if (outcome === "skipped" && isMockupSkipReason(reason)) {
    return without({ outcome, reason });
  }
  const openPoints = parseStored(openPointsSchema, row.openPoints);
  return outcome === "drawn" && openPoints !== undefined && digest !== null
    ? { summary: { outcome, reason: null }, openPoints, digest }
    : without(UNREADABLE);
}

function digestOfMockup(mockup: DrawnMockup): string {
  return new Bun.CryptoHasher("sha256")
    .update(canonicalMockupText(mockup))
    .digest("hex");
}

/**
 * 作った見本の、保存する列の値を作る。指紋は、ここで付ける。
 *
 * @param mockup 作ったか、直した見本。
 * @returns `drawn` の行だけが持つ列の値。
 */
export function drawnColumns(mockup: DrawnMockup) {
  return {
    html: mockup.html,
    openPoints: JSON.stringify(mockup.openPoints),
    digest: digestOfMockup(mockup),
  };
}

/**
 * 人が承認した設計なら、例外を投げる。見本が変わると設計の指紋が変わり、承認が効かなくなるためである。
 *
 * @param db 接続か、トランザクション。
 * @param runId 設計を書いた実行の ID。
 */
export function refuseApprovedDesign(
  db: Pick<AppDatabase, "select">,
  runId: string,
): void {
  const approved = db
    .select({ runId: runDesigns.runId })
    .from(runDesigns)
    .where(and(eq(runDesigns.runId, runId), isNotNull(runDesigns.approvedAt)))
    .get();
  if (approved !== undefined) {
    throw new Error(`The design of the run ${runId} is already approved`);
  }
}

/**
 * SQLite に保存する `DesignMockupRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 画面のモックアップの保存先。
 */
export function createSqliteDesignMockupRepository(
  db: AppDatabase,
): DesignMockupRepository {
  return {
    record(mockup) {
      const { runId, outcome, reason, costUsd, activeMs, createdAt } = mockup;
      refuseApprovedDesign(db, runId);
      const added = db
        .insert(runDesignMockups)
        .values({
          runId,
          outcome,
          reason,
          costUsd,
          activeMs,
          createdAt,
          ...(mockup.outcome === "drawn" ? drawnColumns(mockup) : {}),
        })
        .onConflictDoNothing()
        .returning({ runId: runDesignMockups.runId })
        .all();
      if (added.length === 0) {
        throw new Error(`The run ${runId} already has a mockup`);
      }
    },

    firstUsage(runId) {
      const { costUsd, activeMs } = runDesignMockups;
      return (
        db
          .select({ costUsd, activeMs })
          .from(runDesignMockups)
          .where(eq(runDesignMockups.runId, runId))
          .get() ?? { costUsd: 0, activeMs: 0 }
      );
    },

    findByRun(runId): DesignMockup | undefined {
      const revision = db
        .select()
        .from(runMockupRevisions)
        .where(isCurrentRevisionOf(db, runId))
        .get();
      const row =
        revision ??
        db
          .select()
          .from(runDesignMockups)
          .where(eq(runDesignMockups.runId, runId))
          .get();
      if (row === undefined) return undefined;
      const { html, costUsd, activeMs } = row;
      const createdAt =
        "createdAt" in row
          ? row.createdAt
          : (row.finishedAt ?? row.requestedAt);
      const base = { runId, costUsd, activeMs, createdAt };
      const { summary, openPoints, digest } = readMockupHead(row);
      if (summary.outcome !== "drawn") return { ...base, ...summary };
      return html !== null && digestOfMockup({ html, openPoints }) === digest
        ? { ...base, ...summary, html, openPoints }
        : { ...base, ...UNREADABLE };
    },
  };
}
