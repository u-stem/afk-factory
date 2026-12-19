import { eq } from "drizzle-orm";
import { z } from "zod";

import type { PrClaimCheckRepository } from "@/server/application/ports/pr-claim-check-repository";
import {
  type Claim,
  CLAIM_SOURCES,
  CLAIM_VERDICTS,
  type ClaimCheck,
  isClaimCheckFailureReason,
} from "@/server/domain/pr-claim-check";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { prClaimChecks } from "@/server/infrastructure/db/schema";

type Row = typeof prClaimChecks.$inferSelect;

// 保存する主張の形。読み戻すときに、厳密に確かめる。
const claimsSchema = z.array(
  z.strictObject({
    quote: z.string(),
    verdict: z.enum(CLAIM_VERDICTS),
    source: z.enum(CLAIM_SOURCES),
  }),
);

// 保存した主張の JSON を読む。形が合わなければ undefined。
function parseClaims(json: string): readonly Claim[] | undefined {
  try {
    const parsed = claimsSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 保存した行から、本文の確かめの結果を読み戻す。
 *
 * 読み戻せない行(結果や理由の値を知らない、結果と理由の組が合わない、主張の形が合わない)は、
 * 確かめなかった結果(`unreadable_record`)にする。PR を作る流れと、記録を、読めなくしないため。
 *
 * @param row 保存した行。
 * @param onUnreadable 読み戻せない行を見つけたときに呼ぶ。
 * @returns 本文の確かめの結果。
 */
function readClaimCheck(
  row: Row,
  onUnreadable: (row: Row) => void,
): ClaimCheck {
  if (row.outcome === "checked" && row.reason === null) {
    const claims = parseClaims(row.claims);
    if (claims !== undefined) {
      return {
        outcome: "checked",
        examined: row.commandCount,
        claims,
      };
    }
  } else if (
    row.outcome === "failed" &&
    isClaimCheckFailureReason(row.reason)
  ) {
    return {
      outcome: "failed",
      examined: row.commandCount,
      reason: row.reason,
    };
  }
  onUnreadable(row);
  return {
    outcome: "failed",
    examined: row.commandCount,
    reason: "unreadable_record",
  };
}

/**
 * SQLite に保存する `PrClaimCheckRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 本文の確かめの結果の保存先。
 */
export function createSqlitePrClaimCheckRepository(
  db: AppDatabase,
): PrClaimCheckRepository {
  // 読み戻せない行は、実行ごとに1回だけ `console.error` に書く。読み直しのたびには書かない。
  const logged = new Set<string>();

  return {
    save(runId, check, at) {
      const values = {
        runId,
        outcome: check.outcome,
        reason: check.outcome === "failed" ? check.reason : null,
        commandCount: check.examined,
        claims: JSON.stringify(check.outcome === "checked" ? check.claims : []),
        createdAt: at,
      };
      db.insert(prClaimChecks)
        .values(values)
        .onConflictDoUpdate({ target: prClaimChecks.runId, set: values })
        .run();
    },

    find(runId) {
      const row = db
        .select()
        .from(prClaimChecks)
        .where(eq(prClaimChecks.runId, runId))
        .get();
      return row === undefined
        ? undefined
        : readClaimCheck(row, () => {
            if (logged.has(runId)) return;
            logged.add(runId);
            console.error(
              `Unreadable pull request claim check in run ${runId}`,
            );
          });
    },

    remove(runId) {
      db.delete(prClaimChecks).where(eq(prClaimChecks.runId, runId)).run();
    },
  };
}
