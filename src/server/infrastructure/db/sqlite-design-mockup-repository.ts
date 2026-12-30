import { eq } from "drizzle-orm";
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
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  runDesignMockups,
  runDesigns,
} from "@/server/infrastructure/db/schema";

type Row = typeof runDesignMockups.$inferSelect;

/** 設計の読み出しに使う、見本の行の欄。HTML は、一覧を読むたびに運ばないので、含まない。 */
export type MockupHead = Omit<Row, "html">;

const UNREADABLE = { outcome: "failed", reason: "unreadable_record" } as const;

const openPointsSchema = z.array(z.string());

/** 見本の行の、HTML を除いた読み取り結果。`digest` は、作った見本だけが持つ。 */
type ReadHead = {
  readonly summary: MockupSummary;
  readonly openPoints: readonly string[];
  readonly digest: string | null;
};

function parseOpenPoints(text: string | null): readonly string[] | undefined {
  try {
    return openPointsSchema.safeParse(JSON.parse(text ?? "null")).data;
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
  const openPoints = parseOpenPoints(row.openPoints);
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
      const design = db
        .select({ approvedAt: runDesigns.approvedAt })
        .from(runDesigns)
        .where(eq(runDesigns.runId, runId))
        .get();
      if (design !== undefined && design.approvedAt !== null) {
        throw new Error(`The design of the run ${runId} is already approved`);
      }
      const added = db
        .insert(runDesignMockups)
        .values({
          runId,
          outcome,
          reason,
          costUsd,
          activeMs,
          createdAt,
          ...(mockup.outcome === "drawn"
            ? {
                html: mockup.html,
                openPoints: JSON.stringify(mockup.openPoints),
                digest: digestOfMockup(mockup),
              }
            : {}),
        })
        .onConflictDoNothing()
        .returning({ runId: runDesignMockups.runId })
        .all();
      if (added.length === 0) {
        throw new Error(`The run ${runId} already has a mockup`);
      }
    },

    findByRun(runId): DesignMockup | undefined {
      const row = db
        .select()
        .from(runDesignMockups)
        .where(eq(runDesignMockups.runId, runId))
        .get();
      if (row === undefined) return undefined;
      const { html, costUsd, activeMs, createdAt } = row;
      const base = { runId, costUsd, activeMs, createdAt };
      const { summary, openPoints, digest } = readMockupHead(row);
      if (summary.outcome !== "drawn") return { ...base, ...summary };
      return html !== null && digestOfMockup({ html, openPoints }) === digest
        ? { ...base, ...summary, html, openPoints }
        : { ...base, ...UNREADABLE };
    },
  };
}
