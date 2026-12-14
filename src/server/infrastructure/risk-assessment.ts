import { z } from "zod";

import {
  isRiskTier,
  RISK_REASON_CODES,
  type RiskAssessment,
  type RiskReasonCode,
} from "@/server/domain/risk-tier";

const reasonsSchema = z.array(z.enum(RISK_REASON_CODES));

/** 保存した危険度の読み戻しの結果。 */
type StoredRisk =
  | { readonly kind: "none" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "risk"; readonly risk: RiskAssessment };

/**
 * 保存した危険度の2つの列を、判定に読み戻す。
 *
 * 読み戻せない値(段階が決めた語でない、理由が JSON でないか形が合わない、片方だけがある)は、`unreadable` として返す。
 * 投げない。ほかの実行と一覧を、読めなくしないため。記録がないこと(`none`)とは分ける。
 *
 * @param tier `runs.risk_tier` の値。
 * @param reasons `runs.risk_reasons` の値。
 * @returns 両方が NULL なら `none`。読み戻せれば判定。読み戻せなければ `unreadable`。
 */
export function parseStoredRisk(
  tier: string | null,
  reasons: string | null,
): StoredRisk {
  if (tier === null && reasons === null) return { kind: "none" };
  if (tier === null || reasons === null || !isRiskTier(tier)) {
    return { kind: "unreadable" };
  }
  try {
    const parsed = reasonsSchema.safeParse(JSON.parse(reasons));
    return parsed.success
      ? { kind: "risk", risk: { tier, reasons: parsed.data } }
      : { kind: "unreadable" };
  } catch {
    return { kind: "unreadable" };
  }
}

/**
 * 危険度の理由を、保存する文字列にする。
 *
 * @param reasons 保存する理由。
 */
export function stringifyRiskReasons(
  reasons: readonly RiskReasonCode[],
): string {
  return JSON.stringify(reasons);
}
