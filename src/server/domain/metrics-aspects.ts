import type { AuditFindingAspect } from "@/server/domain/audit-attribution";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import {
  REVIEW_ASPECTS,
  type ReviewAspect,
} from "@/server/domain/review-aspect";

/** レビューの数字を、観点で分ける鍵。`unrecorded` は、観点の記録がないレビューと指摘である。並びは、`afkctl metrics` が出す順である。 */
export const ASPECT_KEYS = [...REVIEW_ASPECTS, "unrecorded"] as const;

/** 監査の指摘を、観点で分ける鍵。`none` は、どの観点にも当たらないと監査が答えた指摘である。 */
export const AUDIT_ASPECT_KEYS = [
  ...REVIEW_ASPECTS,
  "none",
  "unrecorded",
] as const satisfies readonly (AuditFindingAspect | "unrecorded")[];

type AspectKey = (typeof ASPECT_KEYS)[number];

type AuditAspectKey = (typeof AUDIT_ASPECT_KEYS)[number];

/** レビュー1回の、見させた観点と、指摘の観点。`aspects` が null のレビューは、観点を記録する前のものである。 */
export type AspectReading = Pick<ReviewReport, "aspects"> & {
  readonly findings: readonly Pick<
    ReviewReport["findings"][number],
    "aspect" | "label"
  >[];
};

/** 観点ごとの数字の計算に使うもの。 */
export type AspectInput = {
  /** 期間の中に始めた、PR のレビュー。指摘について何も言えないレビューは、入れない。 */
  readonly reviews: readonly AspectReading[];
  /** 期間の中に記録した、PR 前のレビュー。指摘について何も言えないレビューは、入れない。 */
  readonly prePrReviews: readonly AspectReading[];
  /** 期間の中に報告が確定した監査ごとの、すべての指摘の観点。指摘のない監査は空。null は、観点の行がないか、読めない指摘。 */
  readonly audits: readonly (readonly (AuditFindingAspect | null)[])[];
};

/** 1つの観点の、レビューの数字。 */
type AspectReviewCounts = {
  /** その観点を見させたレビューの数。1回のレビューが、いくつもの観点に入る。 */
  readonly reviews: number;
  /** その観点で気づいた指摘の数。 */
  readonly findings: number;
  /** `findings` のうち、`must` の数。 */
  readonly must: number;
};

/** 観点ごとの数字。PR 前と PR 後のレビューは、分けて数える。 */
export type AspectMetrics = {
  readonly prePrReviews: Readonly<Record<AspectKey, AspectReviewCounts>>;
  readonly reviews: Readonly<Record<AspectKey, AspectReviewCounts>>;
  readonly audits: {
    /** 数えた監査の数。指摘のない監査も入る。監査の数が違う期間を、指摘の数だけで比べないため。 */
    readonly count: number;
    /** 監査が、マージの後に見つけた指摘の数。合計は、数えた監査の指摘の数と一致する。 */
    readonly findings: Readonly<Record<AuditAspectKey, number>>;
  };
};

function countReviews(
  readings: readonly AspectReading[],
): Record<AspectKey, AspectReviewCounts> {
  const findings = readings.flatMap((reading) => reading.findings);
  const countsOf = (aspect: ReviewAspect | null): AspectReviewCounts => {
    const found = findings.filter((finding) => finding.aspect === aspect);
    return {
      reviews: readings.filter(({ aspects }) =>
        aspect === null ? aspects === null : aspects?.includes(aspect) === true,
      ).length,
      findings: found.length,
      must: found.filter(({ label }) => label === "must").length,
    };
  };
  return {
    acceptance: countsOf("acceptance"),
    impact: countsOf("impact"),
    design: countsOf("design"),
    ui: countsOf("ui"),
    security: countsOf("security"),
    migration: countsOf("migration"),
    interface: countsOf("interface"),
    operation: countsOf("operation"),
    unrecorded: countsOf(null),
  };
}

function countAuditFindings(
  aspects: AspectInput["audits"][number],
): Record<AuditAspectKey, number> {
  const count = (key: AuditFindingAspect | null) =>
    aspects.filter((aspect) => aspect === key).length;
  return {
    acceptance: count("acceptance"),
    impact: count("impact"),
    design: count("design"),
    ui: count("ui"),
    security: count("security"),
    migration: count("migration"),
    interface: count("interface"),
    operation: count("operation"),
    none: count("none"),
    unrecorded: count(null),
  };
}

/**
 * レビューと監査の指摘を、観点ごとに数える。
 *
 * 見させた観点の数を分母に使えるように、レビューの数も添える。見させた回数の違う観点を、指摘の数だけで比べないためである。
 *
 * @param input 記録から読んだもの。
 * @returns 観点ごとの数字。
 */
export function computeAspectMetrics(input: AspectInput): AspectMetrics {
  return {
    prePrReviews: countReviews(input.prePrReviews),
    reviews: countReviews(input.reviews),
    audits: {
      count: input.audits.length,
      findings: countAuditFindings(input.audits.flat()),
    },
  };
}
