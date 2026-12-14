import { z } from "zod";

import {
  isRiskReasonCode,
  isRiskTier,
  type RiskAssessment,
  type RiskReasonCode,
} from "@/server/domain/risk-tier";

// 理由は、文字列の並びとして読む。今の鍵かどうかは、読んだ後に1つずつ見る。
const reasonsSchema = z.array(z.string());

/** 保存した危険度の読み戻しの結果。 */
type StoredRisk =
  | { readonly kind: "none" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "risk"; readonly risk: RiskAssessment };

/**
 * 保存した危険度の2つの列を、判定に読み戻す。
 *
 * 読み戻せない値(段階が決めた語でない、理由が JSON でない、文字列の並びでない、片方だけがある)は、`unreadable` として返す。
 * 投げない。ほかの実行と一覧を、読めなくしないため。記録がないこと(`none`)とは分ける。
 * 今の鍵にない理由(消したか、名前を変えた鍵)は、その鍵だけを落として、段階と残りの理由を返す。ログには書かない。
 * 保存した値は、書き換えない。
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
      ? {
          kind: "risk",
          risk: { tier, reasons: parsed.data.filter(isRiskReasonCode) },
        }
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
