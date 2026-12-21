import type { Run } from "@/shared/api-types";

/** 危険度の段階の鍵。 */
export type RiskTierKey = NonNullable<Run["risk"]>["tier"];

/** 段階の並び。低い順。サーバーの `RISK_TIERS`(`src/server/domain/risk-tier.ts`)を同じ順で写したもの。テストが、サーバーの並びと突き合わせる。 */
export const RISK_TIER_KEYS: readonly RiskTierKey[] = ["low", "medium", "high"];

/** 段階の表示名。サーバーの `RISK_TIER_LABELS` と同じ語である。PR の本文にも、同じ語を書く。 */
export const RISK_TIER_LABELS = {
  low: "低",
  medium: "中",
  high: "高",
} as const satisfies Record<RiskTierKey, string>;

/** 画面と `afkctl` が、危険度に付ける名前。 */
export const RISK_LABEL = "危険度";

/**
 * 危険度の、読むだけの形。API の実行の `risk` である。
 *
 * 端末では洗った値(`Safe`)を、画面では洗わない値を受けるので、読むだけの形で受ける。
 */
export type RiskView = {
  readonly tier: RiskTierKey;
  readonly reasons: readonly {
    /** 理由の短い名前。表の行の名前と同じ(「マイグレーション」「500行以上」)。 */
    readonly reason: string;
  }[];
};

/**
 * 理由を、1つの文字列にする。
 *
 * @param risk API の実行の `risk`。
 * @returns 理由の名前を「、」でつないだ文字列。理由がなければ(低)空文字。
 */
export function riskReasonsText(risk: RiskView): string {
  return risk.reasons.map((reason) => reason.reason).join("、");
}

/**
 * 危険度を、1行にする。PR の本文の記録と同じ書き方である。
 *
 * @param risk API の実行の `risk`。
 * @returns 「危険度: 高（マイグレーション、依存）」の形の文。理由がなければ(低)、段階だけを書く。
 */
export function riskLine(risk: RiskView): string {
  const label = `${RISK_LABEL}: ${RISK_TIER_LABELS[risk.tier]}`;
  return risk.reasons.length === 0
    ? label
    : `${label}（${riskReasonsText(risk)}）`;
}

/**
 * PR 後のレビューを自動で頼んだことの、読むだけの形。API の実行の `autoReview` である。
 *
 * 端末では洗った値(`Safe`)を、画面では洗わない値を受けるので、読むだけの形で受ける。
 */
export type AutoReviewView = {
  readonly reasons: readonly {
    /** 理由の短い名前(「危険度が高」「200行以上」)。サーバーが鍵から決める。 */
    readonly reason: string;
  }[];
};

/**
 * PR 後のレビューを自動で頼んだことを、1行にする。画面の「危険度」の下と、`afkctl show` が使う。
 *
 * @param autoReview API の実行の `autoReview`。
 * @returns 「PR 後のレビューを自動で依頼（危険度が高、200行以上）」の形の文。
 */
export function autoReviewLine(autoReview: AutoReviewView): string {
  const reasons = autoReview.reasons.map((reason) => reason.reason).join("、");
  return `PR 後のレビューを自動で依頼（${reasons}）`;
}
