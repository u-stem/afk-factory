import type {
  AuditFindingAspect,
  AuditPreventableStage,
} from "@/server/domain/audit-attribution";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import {
  REVIEW_ASPECTS,
  type ReviewAspect,
} from "@/server/domain/review-aspect";

/** レビューの数字を、観点で分ける鍵。`unrecorded` は、観点の記録がないレビューと指摘である。並びは、`afktory metrics` が出す順である。 */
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

/** 監査1件の、指摘と、見直した PR のレビュー。 */
export type AuditReading = {
  /** すべての指摘。`aspect` の null は、観点の行がないか、読めない指摘。`stage` は、監査が答えた「防げた段」で、読めなければ null。 */
  readonly findings: readonly {
    readonly aspect: AuditFindingAspect | null;
    readonly stage: AuditPreventableStage | null;
  }[];
  /**
   * 見直した PR の、PR 前と PR 後のレビューごとの、見た観点。終えられなかった読み手の観点は、入らない。
   * null は、何を見たかを言えないレビューである(観点の記録がないか、指摘について何も言えないか、報告を残さずに終えたか、記録が残っていない)。
   */
  readonly reviews: readonly AspectReading["aspects"][];
  /** PR 前のレビューが、読み手に割り振った観点。読み終えたかは問わない。同じ観点が重なることがある。 */
  readonly picked: readonly ReviewAspect[];
};

/** 観点ごとの数字の計算に使うもの。 */
export type AspectInput = {
  /** 期間の中に始めた、PR のレビュー。指摘について何も言えないレビューは、入れない。 */
  readonly reviews: readonly AspectReading[];
  /** 期間の中に記録した、PR 前のレビュー。指摘について何も言えないレビューは、入れない。 */
  readonly prePrReviews: readonly AspectReading[];
  /** 期間の中に記録した PR 前のレビューのうち、まとめ役が終えたものごとの、落とした指摘の観点。落とさなかったレビューは空。null は、観点の記録がない指摘。 */
  readonly dropped: readonly (readonly (ReviewAspect | null)[])[];
  /** 期間の中に報告が確定した監査。指摘のない監査も入る。 */
  readonly audits: readonly AuditReading[];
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

/** 監査した PR の数と、その監査の、1つの観点の指摘の数。 */
type AuditCoverageCounts = {
  readonly pullRequests: number;
  readonly findings: number;
};

/**
 * 1つの観点の監査の指摘を、レビューにその観点を見させたかで分けた数。
 *
 * 3つの `findings` の合計は、その観点の監査の指摘の数と一致する。3つの `pullRequests` の合計は、数えた監査の数と一致する。
 * `pullRequests` は、その観点の指摘がない PR も数える。見させる機会の数を知らずに、指摘の数だけを比べないためである。
 */
type AuditCoverage = {
  /** レビューのどれかが、その観点を見ていた。 */
  readonly asked: AuditCoverageCounts & {
    /** `findings` のうち、レビューが防げたと監査が答えた数。ほかは、実装や修正など、別の段の問題である。レビューが見つけたのに直されなかった問題も、混ざりうる。 */
    readonly missed: number;
  };
  /** レビューの観点の記録がそろっていて、どれもその観点を選んでいなかった。 */
  readonly notAsked: AuditCoverageCounts;
  /** どちらとも言えない。 */
  readonly unknown: AuditCoverageCounts;
};

/** 観点ごとの数字。PR 前と PR 後のレビューは、分けて数える。 */
export type AspectMetrics = {
  readonly prePrReviews: Readonly<Record<AspectKey, AspectReviewCounts>>;
  readonly reviews: Readonly<Record<AspectKey, AspectReviewCounts>>;
  readonly dropped: {
    /** まとめ役が指摘を確かめ終えた、PR 前のレビューの数。落とさなかったレビューも入る。 */
    readonly count: number;
    /** まとめ役が、起きないと確かめて落とした指摘の数。`prePrReviews` の指摘の数には入らない。 */
    readonly findings: Readonly<Record<AspectKey, number>>;
  };
  readonly audits: {
    /** 数えた監査の数。指摘のない監査も入る。監査の数が違う期間を、指摘の数だけで比べないため。 */
    readonly count: number;
    /** 監査が、マージの後に見つけた指摘の数。合計は、数えた監査の指摘の数と一致する。 */
    readonly findings: Readonly<Record<AuditAspectKey, number>>;
    /** 観点のある指摘を、レビューに見させたかで分けた数。 */
    readonly coverage: Readonly<Record<ReviewAspect, AuditCoverage>>;
  };
};

// 観点ごとに、数を数えて組にする。
function byAspect<T>(
  countOf: (aspect: ReviewAspect) => T,
): Record<ReviewAspect, T> {
  return {
    acceptance: countOf("acceptance"),
    impact: countOf("impact"),
    design: countOf("design"),
    ui: countOf("ui"),
    security: countOf("security"),
    migration: countOf("migration"),
    interface: countOf("interface"),
    operation: countOf("operation"),
  };
}

// 観点の鍵ごとに、数を数えて組にする。
function byAspectKey<T>(
  countOf: (aspect: ReviewAspect | null) => T,
): Record<AspectKey, T> {
  return { ...byAspect(countOf), unrecorded: countOf(null) };
}

function countReviews(
  readings: readonly AspectReading[],
): Record<AspectKey, AspectReviewCounts> {
  const findings = readings.flatMap((reading) => reading.findings);
  return byAspectKey((aspect) => {
    const found = findings.filter((finding) => finding.aspect === aspect);
    return {
      reviews: readings.filter(({ aspects }) =>
        aspect === null ? aspects === null : aspects?.includes(aspect) === true,
      ).length,
      findings: found.length,
      must: found.filter(({ label }) => label === "must").length,
    };
  });
}

function countAuditFindings(
  audits: AspectInput["audits"],
): Record<AuditAspectKey, number> {
  const findings = audits.flatMap((audit) => audit.findings);
  const count = (key: AuditFindingAspect | null) =>
    findings.filter(({ aspect }) => aspect === key).length;
  return { ...byAspectKey(count), none: count("none") };
}

// レビューにその観点を見させたか。見たレビューが1つでもあれば、ほかのレビューの記録がなくても、見させたと言える。
// 次の PR は、見させていないとは言わない。観点の選び方の漏れではないか、漏れだと言えないためである。
// - レビューが1つもない
// - 何を見たかを言えないレビューがある
// - その観点を選んだのに、読み手が終えられなかったか、起こせなかった
function coverageKeyOf(
  { reviews, picked }: AuditReading,
  aspect: ReviewAspect,
): keyof AuditCoverage {
  if (reviews.some((aspects) => aspects?.includes(aspect) === true)) {
    return "asked";
  }
  return reviews.length === 0 ||
    reviews.includes(null) ||
    picked.includes(aspect)
    ? "unknown"
    : "notAsked";
}

// 監査の「防げた段」のうち、レビューの見落としに数える語。
const MISSED_STAGE = "レビュー" satisfies AuditPreventableStage;

function coverageOf(
  audits: AspectInput["audits"],
  aspect: ReviewAspect,
): AuditCoverage {
  const groupOf = (key: keyof AuditCoverage) => {
    const covered = audits.filter(
      (audit) => coverageKeyOf(audit, aspect) === key,
    );
    const findings = covered
      .flatMap((audit) => audit.findings)
      .filter((finding) => finding.aspect === aspect);
    return {
      counts: { pullRequests: covered.length, findings: findings.length },
      missed: findings.filter(({ stage }) => stage === MISSED_STAGE).length,
    };
  };
  const asked = groupOf("asked");
  return {
    asked: { ...asked.counts, missed: asked.missed },
    notAsked: groupOf("notAsked").counts,
    unknown: groupOf("unknown").counts,
  };
}

/**
 * レビューと監査の指摘を、観点ごとに数える。
 *
 * 見させた観点の数を分母に使えるように、レビューの数も添える。見させた回数の違う観点を、指摘の数だけで比べないためである。
 * 監査の指摘は、レビューに見させたかでも分ける。見方の文を直すか、観点の選び方を直すかが、それで変わるためである。
 *
 * @param input 記録から読んだもの。
 * @returns 観点ごとの数字。
 */
export function computeAspectMetrics(input: AspectInput): AspectMetrics {
  return {
    prePrReviews: countReviews(input.prePrReviews),
    reviews: countReviews(input.reviews),
    dropped: {
      count: input.dropped.length,
      findings: byAspectKey(
        (key) => input.dropped.flat().filter((aspect) => aspect === key).length,
      ),
    },
    audits: {
      count: input.audits.length,
      findings: countAuditFindings(input.audits),
      coverage: byAspect((aspect) => coverageOf(input.audits, aspect)),
    },
  };
}
