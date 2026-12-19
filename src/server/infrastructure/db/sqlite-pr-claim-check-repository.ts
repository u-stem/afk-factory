import { eq } from "drizzle-orm";
import { z } from "zod";

import type { PrClaimCheckRepository } from "@/server/application/ports/pr-claim-check-repository";
import {
  type Claim,
  CLAIM_VERDICTS,
  type ClaimCheck,
  claimsOf,
  isClaimCheckFailureReason,
} from "@/server/domain/pr-claim-check";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { prClaimChecks } from "@/server/infrastructure/db/schema";

type Row = typeof prClaimChecks.$inferSelect;

// 保存する主張の形。読み戻すときに、厳密に確かめる。
// 主張を挙げた手(`source`)ごとに形が違う。規則は理由を持たず、判定は理由を持つ。
const claimsSchema = z.array(
  z.discriminatedUnion("source", [
    z.strictObject({
      quote: z.string(),
      verdict: z.literal("unsupported"),
      source: z.literal("rule"),
    }),
    z.strictObject({
      quote: z.string(),
      verdict: z.enum(CLAIM_VERDICTS),
      source: z.literal("judge"),
      reason: z.string(),
    }),
  ]),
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
 * 結果が `complete` の行は、理由を持たない。ほかの結果の行は、理由を持つ。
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
  const examined = row.commandCount;
  if (row.outcome === "complete" && row.reason === null) {
    const claims = parseClaims(row.claims);
    if (claims !== undefined) return { outcome: "complete", examined, claims };
  } else if (
    (row.outcome === "commands_only" || row.outcome === "judge_only") &&
    isClaimCheckFailureReason(row.reason)
  ) {
    const claims = parseClaims(row.claims);
    if (claims !== undefined) {
      return { outcome: row.outcome, examined, claims, reason: row.reason };
    }
  } else if (
    row.outcome === "failed" &&
    isClaimCheckFailureReason(row.reason)
  ) {
    return { outcome: "failed", examined, reason: row.reason };
  }
  onUnreadable(row);
  return { outcome: "failed", examined, reason: "unreadable_record" };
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
        reason: check.outcome === "complete" ? null : check.reason,
        commandCount: check.examined,
        claims: JSON.stringify(claimsOf(check)),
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
