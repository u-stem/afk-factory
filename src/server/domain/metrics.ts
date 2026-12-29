import {
  type ChangeFlagGroupKey,
  changeFlagGroupOf,
  type ChangeSizeKey,
  changeSizeKeyOf,
  mapChangeFlagGroups,
  mapChangeSizes,
  mapReviewFlagKinds,
} from "@/server/domain/change-size";
import type { ChangeSummary } from "@/server/domain/change-summary";
import {
  type FindingEntryFacts,
  type FindingFixStatus,
  judgeFindingFixOfOrigin,
} from "@/server/domain/finding-fix-status";
import {
  type AspectInput,
  type AspectMetrics,
  type AspectReading,
  computeAspectMetrics,
} from "@/server/domain/metrics-aspects";
import {
  computeFailureCounts,
  computeStopReasons,
  type FailureRecordInput,
  groupInternalErrors,
  type InternalErrorGroups,
  isStoppedRun,
  type RecordedCount,
  type StartedRun,
  type StopReasonMetrics,
} from "@/server/domain/metrics-failures";
import {
  computeSendBacks,
  type SendBackInput,
  type SendBackMetrics,
} from "@/server/domain/metrics-send-backs";
import type { PostMergeCi } from "@/server/domain/post-merge";
import {
  type PrePrReview,
  type PrePrReviewFailureReason,
  type PrePrReviewSkipReason,
} from "@/server/domain/pre-pr-review";
import {
  FINDING_DEPTHS,
  FINDING_LABELS,
  type FindingLabel,
  type ReviewReport,
} from "@/server/domain/pull-request-review";
import type { ReviewFlagKind } from "@/server/domain/review-flags";
import {
  mapRiskGroups,
  type RiskGroupKey,
  riskGroupOf,
  type RiskTier,
} from "@/server/domain/risk-tier";
import type { CloseReason } from "@/server/domain/run";

/**
 * 集計の期間。
 *
 * `since` は含み、`until` は含まない。null は、その側に端がない。
 */
export type MetricsPeriod = {
  readonly since: Date | null;
  readonly until: Date | null;
};

/** 割合の分子と分母。分母が 0 なら、割合は出せない。 */
type Ratio = {
  readonly numerator: number;
  readonly denominator: number;
};

/** 期間の中でマージされたか閉じられた PR の、その実行。時刻は UTC のミリ秒。 */
export type PullRequestOutcome = {
  readonly runId: string;
  readonly workItemId: string;
  readonly outcome: "merged" | "closed";
  readonly closeReason: CloseReason | null;
  /** 人が足したコミットの数。数えていないか、閉じた PR なら null。 */
  readonly humanCommitCount: number | null;
  /** この実行が作った PR に、人が出した修正依頼のうち、人が直しを求めたものの数。実行を始めた依頼から、答えだけで終えたものと、PR の終わりで中止になったものを除く。 */
  readonly humanChangeRequestCount: number;
  /** この実行が作った PR に、レビューの指摘から始めた修正の数。人の修正依頼には数えない(`humanChangeRequestCount`)。実行を始めた依頼から、答えだけで終えたものと、PR の終わりで中止になったものを除く。 */
  readonly findingRevisionCount: number;
  /** この実行が作った PR まで続く連なりで、人が補足を渡して続きを始めた入力待ちの止まりの数。答えただけで続きを始めていない止まりは数えない。 */
  readonly humanInputCount: number;
  readonly fixCount: number;
  /** タスクを登録した時刻。 */
  readonly createdAt: number;
  /** その実行で、タスクが確認待ちに移った最初の時刻。履歴がなければ null。 */
  readonly reviewedAt: number | null;
  /** 確認待ちの状態で、PR が人を待った時間(ミリ秒)。確認待ちの履歴がなければ null。 */
  readonly inReviewMs: number | null;
  /** マージの後の CI の結果。まだ決まっていないか、見張っていなければ null。 */
  readonly postMergeCi: PostMergeCi | null;
  /** この PR のタスクを原因として結んだ不具合のタスクがあるか。削除した不具合のタスクも数える。完全に消えたタスクは、結びも消えるので数えない。 */
  readonly hasLaterDefect: boolean;
  /** この PR の、変更の要約。PR を push した実行(PR を作った実行と修正の実行)のうち、要約を持つ最新の実行のもの。1つもなければ null。 */
  readonly changeSummary: ChangeSummary | null;
  /** この PR の、危険度の段階。PR を push した実行のうち、危険度を持つ最新の実行のもの。1つもなければ null。要約とは別の実行のものでありうる。 */
  readonly riskTier: RiskTier | null;
};

/** タスクの状態の履歴の1行。`id` は足した順の通し番号で、`at` は UTC のミリ秒。 */
export type StatusStep = {
  readonly id: number;
  readonly toStatus: string;
  readonly at: number;
};

/** 実行の費用(米ドル)と、動いていた時間(ミリ秒)。 */
type RunCost = { readonly costUsd: number; readonly activeMs: number };

/** `must` の指摘を、確かめた深さで分ける鍵。`unrecorded` は、深さの記録がない指摘である。並びは、画面と `afkctl metrics` が出す順である。 */
export const MUST_DEPTH_KEYS = [...FINDING_DEPTHS, "unrecorded"] as const;

/** `must` の指摘を、確かめた深さで分ける鍵の1つ。 */
type MustDepthKey = (typeof MUST_DEPTH_KEYS)[number];

/** 期間の中に始めた、報告を残したレビューの実行。 */
export type ReviewOutcome = {
  /**
   * コードを動かし始めたか。方式ではなく、動かし始めたかで決める。
   * 動かし始めた後に止めたレビュー(`stopped`)も真である。読むだけのレビューと、動かし始める前に動かさないと決めたレビューは偽。
   */
  readonly executed: boolean;
  readonly costUsd: number;
  readonly activeMs: number;
  /** 報告の指摘の印。報告が指摘について何も言えないとき(決まった形の報告が得られなかったか、動かさずに終えたか、省いて指摘が残らなかった)は null。 */
  readonly findingLabels: readonly FindingLabel[] | null;
  /** 報告の `must` の指摘の、確かめた深さ(`mustDepthsOf`)。 */
  readonly mustDepths: readonly MustDepthKey[];
  /** 観点ごとの数字に使う、見させた観点と指摘の観点。指摘について何も言えないときは null。 */
  readonly aspectReading: AspectReading | null;
  /** レビューした PR の差分の要約。記録がなければ(既定のブランチ以外が向き先の PR、この記録を足す前のレビュー)null。 */
  readonly changeSummary: ChangeSummary | null;
};

/**
 * レビューの報告から、指摘の印の並びを作る。
 *
 * 決まった形の報告が得られなかったとき(`unstructured`)と、動かすつもりで動かさずに終えたとき(`stopped`)は、
 * 指摘が空でも、指摘がないとは言えないので、null にする。
 * 長さか件数の上限で省いた報告(`truncated`)も、指摘が1件も残っていなければ、指摘がないとは言えないので、null にする。
 * 指摘が残っていれば、印を並べる。指摘は強い順に並べてから省くので、`must` の有無は変わらない。件数は、省いた分だけ小さくなりうる。
 *
 * @param report 保存したレビュー報告。
 * @returns 指摘の印。指摘について何も言えないときは null。
 */
export function findingLabelsOf(
  report: ReviewReport,
): readonly FindingLabel[] | null {
  return report.unstructured ||
    report.outcome === "stopped" ||
    (report.truncated && report.findings.length === 0)
    ? null
    : report.findings.map((finding) => finding.label);
}

/**
 * レビューの報告から、`must` の指摘の、確かめた深さの並びを作る。
 *
 * @param report 保存したレビュー報告。
 * @returns `must` の指摘ごとの深さ。記録がない指摘は `unrecorded`。指摘について何も言えない報告(`findingLabelsOf`)は、空。
 */
export function mustDepthsOf(report: ReviewReport): readonly MustDepthKey[] {
  if (findingLabelsOf(report) === null) return [];
  return report.findings
    .filter((finding) => finding.label === "must")
    .map((finding) => finding.depth ?? "unrecorded");
}

// レビューの報告から、観点ごとの数字に使う分を取り出す。指摘について何も言えない報告(`findingLabelsOf`)は null。
function aspectReadingOf(report: ReviewReport): AspectReading | null {
  return findingLabelsOf(report) === null
    ? null
    : {
        aspects: report.aspects,
        findings: report.findings.map(({ aspect, label }) => ({
          aspect,
          label,
        })),
      };
}

/**
 * PR のレビューの報告から、見た観点を取り出す。監査の指摘を、見させたかで分けるのに使う。
 *
 * @param report 保存したレビュー報告。
 * @returns 見た観点。観点の記録がないか、指摘について何も言えない報告(`findingLabelsOf`)は、何を見たかも言えないので null。
 */
export function aspectsReadOf(report: ReviewReport): AspectReading["aspects"] {
  return aspectReadingOf(report)?.aspects ?? null;
}

/**
 * レビューの報告から、数える1件を作る。
 *
 * 指摘の印は、`findingLabelsOf` の決まりで決める。
 *
 * @param report 保存したレビュー報告。
 * @param costUsd その実行の費用(米ドル)。
 * @param activeMs その実行の動いていた時間(ミリ秒)。
 * @param changeSummary その実行が記録した、レビューした PR の差分の要約。なければ null。
 */
export function reviewOutcomeOf(
  report: ReviewReport,
  costUsd: number,
  activeMs: number,
  changeSummary: ChangeSummary | null,
): ReviewOutcome {
  return {
    executed: report.executed,
    costUsd,
    activeMs,
    findingLabels: findingLabelsOf(report),
    mustDepths: mustDepthsOf(report),
    aspectReading: aspectReadingOf(report),
    changeSummary,
  };
}

/**
 * 指摘の結果の分け方。指摘の直し方の状態(`FindingFixStatus`)に、状態を言えないもの(`undetermined`)を足す。
 *
 * 状態を言えないのは、人が取り下げた依頼、答えのない成功、上限に達して書けなかった返事、コミットのない `fix`、実行が消えた依頼、元のタスクが消えた「修正中」である(`judgeFindingFixOfOrigin`)。
 * 足すことで、結果の件数の合計が、渡した指摘の件数と必ず一致する。
 * 並びは、画面と `afkctl metrics` が出す順である。
 */
export const FINDING_OUTCOMES = [
  "fixed",
  "declined",
  "answered",
  "failed",
  "fixing",
  "undetermined",
] as const satisfies readonly (FindingFixStatus | "undetermined")[];

/** 指摘の結果の分け方の1つ。 */
type FindingOutcome = (typeof FINDING_OUTCOMES)[number];

/**
 * 期間の中に始めたレビューの実行の指摘のうち、元のタスクに渡したもの1件。
 *
 * 状態は、ここでは決めない。記録から読んだ材料だけを持ち、数えるときに決める(`computeMetrics`)。
 */
export type HandedOffFinding = {
  readonly label: FindingLabel;
  /** 指摘を運んだ依頼の中身。持ち越した指摘は、持ち越した先の中身も含む。 */
  readonly entries: readonly FindingEntryFacts[];
  /** 依頼を受けた元のタスクが、削除されずに残っているか。 */
  readonly originExists: boolean;
};

/**
 * PR 前のレビューの記録1件から、数えるもの。
 *
 * レビューした(`reviewed`)ときだけ、費用と指摘の印を持つ。
 * 指摘の印は、報告が指摘について何も言えないとき(`findingLabelsOf`)は null。
 */
export type PrePrReviewRecord =
  | {
      readonly outcome: "reviewed";
      readonly costUsd: number;
      readonly findingLabels: readonly FindingLabel[] | null;
      readonly mustDepths: readonly MustDepthKey[];
      readonly aspectReading: AspectReading | null;
    }
  | {
      readonly outcome: "failed";
      readonly reason: PrePrReviewFailureReason;
    }
  | {
      readonly outcome: "skipped";
      readonly reason: PrePrReviewSkipReason;
    };

/**
 * PR 前のレビューの記録から、数える1件を作る。
 *
 * @param review 保存した PR 前のレビューの記録。
 */
export function prePrReviewRecordOf(review: PrePrReview): PrePrReviewRecord {
  if (review.outcome === "reviewed") {
    return {
      outcome: "reviewed",
      costUsd: review.costUsd,
      findingLabels: findingLabelsOf(review.report),
      mustDepths: mustDepthsOf(review.report),
      aspectReading: aspectReadingOf(review.report),
    };
  }
  return review.outcome === "failed"
    ? { outcome: "failed", reason: review.reason }
    : { outcome: "skipped", reason: review.reason };
}

/**
 * PR 前のレビューの記録から、見た観点を取り出す。監査の指摘を、見させたかで分けるのに使う。
 *
 * @param record 数える1件。
 * @returns 見た観点(`aspectsReadOf`)。読み戻せない記録は null。見送ったか終えられなかったレビューは、どの観点も見終えていないので undefined。
 */
export function aspectsReadBeforePullRequest(
  record: PrePrReviewRecord,
): AspectReading["aspects"] | undefined {
  if (record.outcome === "reviewed") {
    return record.aspectReading?.aspects ?? null;
  }
  return record.reason === "unreadable_record" ? null : undefined;
}

/**
 * PR を作った実行の、PR 前のレビューの指摘の印を、実行ごとにまとめる。
 *
 * 結ぶのは、実行の最後の記録である。最後の記録がレビューした記録で、指摘について言えるときだけ、印を返す。
 * 指摘を直してから push した実行は、push したコミットが、レビューしたコミットの後になる。そのため、コミットでは結ばない。
 * 印は、レビューした記録のうち、指摘について言える記録の印を、すべて合わせたものである。
 * 直した後の最後のレビューに `must` がなくても、前のレビューが `must` を見ていれば、`must` を含む。
 * 前のレビューに、指摘について言えないものがあり、どのレビューも `must` を見ていなければ、`must` がないとは言えないので、null を返す。
 * 読み戻せない前の記録も、指摘について言えないレビューに数える。
 *
 * @param records 実行の PR 前のレビューの記録。記録した順に並べる。
 * @returns 合わせた指摘の印。記録がないか、最後の記録が見送り、失敗、指摘について言えないレビューなら null。
 */
export function prePrFindingLabelsOfRun(
  records: readonly PrePrReviewRecord[],
): readonly FindingLabel[] | null {
  const last = records.at(-1);
  if (last?.outcome !== "reviewed" || last.findingLabels === null) return null;
  // 読み戻せない記録は、レビューした記録だったかもしれないので、指摘について言えないレビューと同じに扱う。
  const reviewed = records.flatMap((record) => {
    if (record.outcome === "reviewed") return [record.findingLabels];
    return record.reason === "unreadable_record" ? [null] : [];
  });
  const labels = reviewed.flatMap((one) => one ?? []);
  if (!labels.includes("must") && reviewed.includes(null)) return null;
  return labels;
}

/**
 * PR 前のレビューの記録を、実行ごとにまとめる。
 *
 * PR を分ける数字と、PR 前と PR 後の突き合わせが、同じまとめ方で結ぶように、どちらもこれを使う。
 *
 * @param entries 実行ごとの記録。同じ実行の記録は、記録した順に並べる。
 * @returns 実行の ID ごとの、記録した順の記録。
 */
export function prePrRecordsByRun(
  entries: PrePrReviewInput["atPullRequests"],
): ReadonlyMap<string, readonly PrePrReviewRecord[]> {
  const byRun = new Map<string, PrePrReviewRecord[]>();
  for (const { runId, record } of entries) {
    const found = byRun.get(runId);
    if (found === undefined) byRun.set(runId, [record]);
    else found.push(record);
  }
  return byRun;
}

/**
 * PR 後のレビューと、PR を作った実行の PR 前のレビューの1組。どちらも指摘の印で、言えないときは null。
 * PR 前の印は、実行ごとにまとめたもの(`prePrFindingLabelsOfRun`)である。
 */
export type PrePrReviewPair = {
  readonly pre: readonly FindingLabel[] | null;
  readonly post: readonly FindingLabel[] | null;
};

/** PR 前のレビューの数字の計算に使う、記録から読んだもの。 */
type PrePrReviewInput = {
  /** 期間の中に記録した PR 前のレビュー。記録した時刻で期間に入れる。 */
  readonly records: readonly PrePrReviewRecord[];
  /**
   * 期間の中に終わった PR を作った実行の、PR 前のレビューの記録。
   * 同じ実行の記録は、記録した順に並ぶ。記録のない PR は入らない。
   */
  readonly atPullRequests: readonly {
    readonly runId: string;
    readonly record: PrePrReviewRecord;
  }[];
  /**
   * 期間の中に始めた PR 後のレビューのうち、PR を作った実行が push したコミットを読み、その実行の最後の PR 前の記録がレビューした記録であるもの。
   * PR 後のレビューは、その先頭のコミットで最初に報告を残した実行である。
   */
  readonly pairs: readonly PrePrReviewPair[];
};

/** 1つのモデル名ごとの、呼び出しの記録の合計。`model` が null の行は、モデル名を知らせなかった呼び出しである。 */
export type ModelCallRow = {
  readonly model: string | null;
  /** 依頼の記録(`request`)の数。 */
  readonly requests: number;
  /** 失敗の記録(`error`)の数。 */
  readonly failures: number;
  /** 依頼の費用の合計(100万分の1米ドル)。費用を持つ依頼がなければ null。 */
  readonly costUsdMicros: number | null;
};

/** 1つのモデルと effort の組ごとの、呼び出しの記録の合計。`effort` が null の行は、effort の記録がない呼び出しである。 */
export type ModelEffortCallRow = ModelCallRow & {
  readonly effort: string | null;
};

/**
 * 期間の数字に出す行の数の上限。モデルごとの行(`models`)と、モデルと effort の組ごとの行(`byEffort`)の、それぞれに掛ける。
 * これを超える行は、1つの行(`others`)にまとめる。
 * モデルと effort の名前は、起動の接続の値を知る送り手が決めるので、1回の起動が、異なる名前を2000件まで残せる。
 * まとめないと、応答と画面の表が、数千行になる。上位だけで、使い分けは読める。
 */
export const MODEL_CALL_ROWS = 20;

/**
 * 記録から読む集計の行の数の上限。モデルごとの行と、モデルと effort の組ごとの行の、それぞれに掛ける。`MODEL_CALL_ROWS` よりずっと大きく、悪意のある起動が、集計の結果を数万行にさせないための歯止めである。
 * 超えた分は、読まない。まとめる行の合計は、読んだ行ではなく、全体の合計(`ModelCallsInput.totals`)から引いて決める。
 */
export const MODEL_CALL_GROUPS_READ = 1000;

/** モデルごとの呼び出しの、全体の合計。行を打ち切っても、全体を数える。 */
type ModelCallTotals = {
  /** モデルの名前の数。名前のない行も1つに数える。 */
  readonly models: number;
  /** モデルと effort の組の数。名前や effort のない組も数える。 */
  readonly groups: number;
  readonly requests: number;
  readonly failures: number;
  /** 依頼の費用の合計(100万分の1米ドル)。費用を持つ依頼がなければ null。 */
  readonly costUsdMicros: number | null;
};

/** モデルごとの呼び出しの計算に使う、記録から読んだもの。 */
type ModelCallsInput = {
  /** 期間の中に始めた(`system/init` を受けた)起動の数。 */
  readonly launches: number;
  /** `launches` のうち、記録を1件以上持つ起動の数。 */
  readonly launchesWithRecords: number;
  /** モデル名ごとの合計。順は問わない。多いときは、上位だけを読んだもの(`MODEL_CALL_GROUPS_READ`)。 */
  readonly models: readonly ModelCallRow[];
  /** モデルと effort の組ごとの合計。順と、多いときの打ち切りは、`models` と同じ。 */
  readonly byEffort: readonly ModelEffortCallRow[];
  /** 全体の合計。`models` の合計と、読まなかった行の合計を足したもの。`byEffort` から見ても、同じ合計である。 */
  readonly totals: ModelCallTotals;
};

/**
 * 記録から、どこまで読むか。
 *
 * - `full`: 期間の数字のすべて
 * - `series`: 区切りごとの数字(`SeriesMetrics`)が使う分だけ。期間だけの欄(`PeriodOnlyMetric`)の分は読まない
 */
export type MetricsScope = "full" | "series";

/** 数字の計算に使う、記録から読んだもの。 */
export type MetricsInput = {
  readonly pullRequests: readonly PullRequestOutcome[];
  readonly startedRuns: readonly StartedRun[];
  /** 期間の中の、利用者の「やり直す」の数。 */
  readonly retryCount: number;
  /** 期間の中でマージされたタスクの、すべての実行(失敗した回を含む)。 */
  readonly mergedItemRuns: readonly RunCost[];
  /** 期間の中に始めた、レビューの流れのタスクの実行のうち、報告を残したもの。失敗した実行と、中止した実行と、動いている実行は入らない。 */
  readonly reviews: readonly ReviewOutcome[];
  /**
   * 期間の中に始めたレビューの実行の指摘のうち、元のタスクに渡したもの。
   * 渡していない指摘と、レビューのタスクを完全に消して実行が分からなくなった指摘は入らない。
   */
  readonly handedOffFindings: readonly HandedOffFinding[];
  /** PR 前のレビュー。 */
  readonly prePrReviews: PrePrReviewInput;
  /** モデルごとの呼び出し。起動を始めた時刻で期間に入れる。 */
  readonly modelCalls: ModelCallsInput;
  /** 差し戻しと修正依頼。 */
  readonly sendBacks: SendBackInput;
  /** 期間の中に報告が確定した監査ごとの、すべての指摘の観点と、見直した PR のレビューが見た観点。 */
  readonly auditAspects: AspectInput["audits"];
  /** 期間の中に記録した PR 前のレビューで、まとめ役が落とした指摘の観点。 */
  readonly droppedAspects: AspectInput["dropped"];
  /** 内部エラーと、予期しない停止。 */
  readonly failures: FailureRecordInput;
};

/** 渡した指摘の、結果ごとの件数。 */
type FindingOutcomeCounts = Readonly<Record<FindingOutcome, number>>;

/** 元のタスクに渡した指摘のその後の数字。 */
type FindingOutcomeMetrics = {
  /** 渡した指摘の件数。 */
  readonly handedOffCount: number;
  /** 結果ごとの件数。合計は `handedOffCount` と一致する。 */
  readonly counts: FindingOutcomeCounts;
  /** 指摘の印ごとの、結果ごとの件数。印ごとの合計の、さらに合計は `handedOffCount` と一致する。 */
  readonly countsByLabel: Readonly<Record<FindingLabel, FindingOutcomeCounts>>;
};

/** レビューの数字。出せない数字は null。 */
type ReviewMetrics = {
  readonly count: number;
  /** コードを動かし始めたレビューの数。動かし始めた後に止めたレビューも入る。 */
  readonly executedCount: number;
  /** コードを動かし始めなかったレビューの数。読むだけの方式のレビューと、動かし始める前に動かさないと決めたレビューを含む。 */
  readonly readOnlyCount: number;
  /** レビュー1回あたりの費用(米ドル)。失敗した実行と、中止した実行は入らない。 */
  readonly costUsdPerReview: number | null;
  readonly costUsdPerExecutedReview: number | null;
  readonly costUsdPerReadOnlyReview: number | null;
  /** レビュー1回あたりの動いていた時間(ミリ秒)。 */
  readonly activeMsPerReview: number | null;
  /** 指摘の印ごとの件数の合計。指摘について何も言えないレビュー(`findingLabels` が null)は入らない。上限で省いたレビューの分は、省いた指摘を含まないので、実際より小さいことがある。 */
  readonly findingCounts: Readonly<Record<FindingLabel, number>>;
  /** `findingCounts` の `must` を、確かめた深さで分けた件数。推測のままの `must` を、再現した `must` と同じ1件に見せないため。 */
  readonly mustDepthCounts: Readonly<Record<MustDepthKey, number>>;
  /** `findingCounts` の合計。 */
  readonly findingTotal: number;
  /** 指摘が1件もなかったレビューの割合。分母は、指摘について何か言えるレビュー。 */
  readonly withoutFindings: Ratio;
  /** `must` の指摘が1件以上あったレビューの割合。分母は、指摘について何か言えるレビュー。 */
  readonly withMust: Ratio;
  /** 元のタスクに渡した指摘のその後。指摘は、書いたレビューの実行を始めた時刻で期間に入れる。 */
  readonly findingOutcomes: FindingOutcomeMetrics;
};

/**
 * PR の数字のうち、PR を区分に分けても同じ決まりで数えるもの。
 * 区分ごとと、期間の全体の両方が、この形を使う(`pullRequestGroupMetrics`)。
 */
type PullRequestGroupMetrics = {
  readonly pullRequestCount: number;
  readonly mergedCount: number;
  /** 人がコミットも修正依頼も足さずにマージされた PR の割合。 */
  readonly mergedUntouched: Ratio;
  /** マージした PR のうち、そのタスクを原因のタスクとして結んだ不具合のタスクがあるものの割合。 */
  readonly laterDefects: Ratio;
  /** 終わった PR の、人の修正依頼の合計。1件あたりは、`pullRequestCount` で割る。 */
  readonly humanChangeRequestTotal: number;
};

/**
 * レビューの数字のうち、レビューを区分に分けても同じ決まりで数えるもの。
 * 区分ごとと、期間の全体の両方が、同じ数え方を使う(`reviewGroupMetrics`)。
 */
type ReviewGroupMetrics = {
  readonly count: number;
  /** レビュー1回あたりの費用(米ドル)。区分に1回もなければ null。 */
  readonly costUsdPerReview: number | null;
  /** 指摘の件数の合計。指摘について何も言えないレビューは入らない。 */
  readonly findingTotal: number;
  /** 指摘について何か言えるレビューの数。レビュー1回あたりの指摘の件数は、`findingTotal` をこの数で割る。 */
  readonly findingReviewCount: number;
  /** `must` の指摘が1件以上あったレビューの割合。分母は、指摘について何か言えるレビュー。 */
  readonly withMust: Ratio;
};

/**
 * PR と、レビューした PR の差分を、変更の要約で区分に分けた数字。
 *
 * どの区分も、記録がない PR とレビューを、`unrecorded` に入れる。区分の件数の合計は、全体の件数と一致する。
 */
type ChangeBreakdown = {
  readonly pullRequests: {
    /** 変更の大きさ(足した行と消した行の合計)の区分ごと。 */
    readonly bySize: Readonly<Record<ChangeSizeKey, PullRequestGroupMetrics>>;
    /** 人の確認が要る変更の印の有無ごと。 */
    readonly byFlag: Readonly<
      Record<ChangeFlagGroupKey, PullRequestGroupMetrics>
    >;
    /** 印の種類ごと。印が複数の種類に当たった PR は、当たった種類のそれぞれに入る。種類ごとの合計は、PR の件数と一致しない。 */
    readonly byFlagKind: Readonly<
      Record<ReviewFlagKind, PullRequestGroupMetrics>
    >;
    /** 危険度の段階ごと。記録がない PR は `unrecorded`(初期設定の PR、差分を読めなかった PR、この記録を足す前の PR)。 */
    readonly byRisk: Readonly<Record<RiskGroupKey, PullRequestGroupMetrics>>;
  };
  readonly reviews: {
    /** レビューした PR の差分の、大きさの区分ごと。 */
    readonly bySize: Readonly<Record<ChangeSizeKey, ReviewGroupMetrics>>;
  };
};

/**
 * PR を、PR を作った実行の、PR 前のレビューの結果で分けた区分。並びは、画面と `afkctl metrics` が出す順である。
 *
 * - `with_must`: レビューして、`must` の指摘が1件以上あった
 * - `without_must`: レビューして、`must` の指摘が1件もなかった
 * - `not_reviewed`: 記録がないか、見送ったか、終えられなかったか、指摘について何も言えなかった
 */
export const PRE_PR_RESULT_KEYS = [
  "with_must",
  "without_must",
  "not_reviewed",
] as const;

/** PR 前のレビューの結果の区分の鍵。 */
type PrePrResultKey = (typeof PRE_PR_RESULT_KEYS)[number];

/**
 * PR 前と PR 後のレビューが、`must` を見たかの組み合わせごとの数。
 * PR 後のレビューは、PR を作った実行が push したコミットを読む。PR 前のレビューは、その実行のすべてのレビューを合わせる(`prePrFindingLabelsOfRun`)。
 */
type PrePrReviewAgreement = {
  /** 数えた組の数。どちらかのレビューが、指摘について何も言えない組は入らない。 */
  readonly pairCount: number;
  /** どちらも `must` を見た。PR 前が見て直した `must` と、PR 後が見た別の `must` の組を含む。 */
  readonly bothMust: number;
  /** PR 前だけが `must` を見た。PR 前のレビューが見て、push の前に直したものを含む。 */
  readonly preOnlyMust: number;
  /** PR 後だけが `must` を見た。PR 前のレビューが、1件も `must` を見なかった組である。 */
  readonly postOnlyMust: number;
  /** どちらも `must` を見なかった。 */
  readonly neitherMust: number;
};

/** PR 前のレビューの数字。 */
type PrePrReviewMetrics = {
  /** 結果ごとの件数。 */
  readonly outcomeCounts: Readonly<Record<PrePrReview["outcome"], number>>;
  /** 終えられなかった(`failed`)レビューの、理由ごとの件数。 */
  readonly failureReasonCounts: Readonly<
    Record<PrePrReviewFailureReason, number>
  >;
  /** 見送った(`skipped`)レビューの、理由ごとの件数。 */
  readonly skipReasonCounts: Readonly<Record<PrePrReviewSkipReason, number>>;
  /** レビューした(`reviewed`)レビュー1回あたりの費用(米ドル)。1回もなければ null。 */
  readonly costUsdPerReview: number | null;
  /** 指摘の印ごとの件数の合計。PR のレビュー(`ReviewMetrics`)と同じ決まりで数える。 */
  readonly findingCounts: Readonly<Record<FindingLabel, number>>;
  /** `findingCounts` の `must` を、確かめた深さで分けた件数。 */
  readonly mustDepthCounts: Readonly<Record<MustDepthKey, number>>;
  /** `findingCounts` の合計。 */
  readonly findingTotal: number;
  /** 指摘が1件もなかったレビューの割合。分母は、指摘について何か言えるレビュー。 */
  readonly withoutFindings: Ratio;
  /** `must` の指摘が1件以上あったレビューの割合。分母は、指摘について何か言えるレビュー。 */
  readonly withMust: Ratio;
  /** PR を、PR を作った実行の、PR 前のレビューの結果で分けた数字。 */
  readonly byResult: Readonly<Record<PrePrResultKey, PullRequestGroupMetrics>>;
  /** PR 前と PR 後のレビューの突き合わせ。 */
  readonly agreement: PrePrReviewAgreement;
};

/** モデルごとの呼び出しの数字。 */
type ModelCallMetrics = {
  /** 期間の中に始めた起動の数。 */
  readonly launches: number;
  /** `launches` のうち、記録が届いた起動の数。記録は、欠けることがある。 */
  readonly launchesWithRecords: number;
  /**
   * モデル名ごとの数。費用の高い順、同じなら依頼の多い順、同じなら名前の順で、名前のない行は最後。
   * 実行の費用(`costUsdPerMerge` など)とは別の出どころで、足し合わせない。
   */
  readonly models: readonly {
    readonly model: string | null;
    readonly requests: number;
    readonly failures: number;
    /** 依頼の費用の合計(米ドル)。費用を持つ依頼がなければ null。 */
    readonly costUsd: number | null;
  }[];
  /**
   * 上限(`MODEL_CALL_ROWS`)を超えて、`models` に入れなかったモデルを、まとめた1行。まとめるものがなければ null。
   * 合計は、全体の合計から、`models` の合計を引いて決める。費用は、まとめたモデルの費用がなくても、0 になりうる。
   */
  readonly others: {
    /** まとめたモデルの数。 */
    readonly models: number;
    readonly requests: number;
    readonly failures: number;
    readonly costUsd: number | null;
  } | null;
  /** 同じ呼び出しを、モデルと effort の組ごとに分けた数。`rows` と `others` の合計は、`models` と `others` の合計と同じである。 */
  readonly byEffort: {
    /** 組ごとの数。順は `models` と同じで、すべて同じなら effort の名前の順、effort のない行は後ろ。 */
    readonly rows: readonly {
      readonly model: string | null;
      /** 実際に使われた effort。記録がなければ null。 */
      readonly effort: string | null;
      readonly requests: number;
      readonly failures: number;
      readonly costUsd: number | null;
    }[];
    /** 上限(`MODEL_CALL_ROWS`)を超えて、`rows` に入れなかった組を、まとめた1行。まとめるものがなければ null。 */
    readonly others: {
      /** まとめた組の数。 */
      readonly groups: number;
      readonly requests: number;
      readonly failures: number;
      readonly costUsd: number | null;
    } | null;
  };
};

/**
 * 期間の数字だけが持ち、区切りごとの数字には入れない欄。
 * 区切りが100まであり、これらの分だけ応答が大きくなるため。
 */
export type PeriodOnlyMetric =
  | "byChange"
  | "prePrReviews"
  | "modelCalls"
  | "sendBacks"
  | "byAspect"
  | "stopReasons"
  | "internalErrorGroups";

/** 区切りごとの数字。期間の数字(`Metrics`)から、期間だけの欄(`PeriodOnlyMetric`)を除いたもの。 */
export type SeriesMetrics = Omit<Metrics, PeriodOnlyMetric>;

/** 期間の数字。出せない数字は null。 */
export type Metrics = {
  readonly pullRequestCount: number;
  readonly mergedCount: number;
  readonly closedCount: number;
  /** 閉じた PR の、理由ごとの数。`unset` はまだ選んでいないもの。 */
  readonly closeReasonCounts: Readonly<Record<CloseReason | "unset", number>>;
  /** 主な指標。人がコミットも修正依頼も足さずにマージされた PR の、終わった PR の中の割合。 */
  readonly mergedUntouched: Ratio;
  /** 人がコミットを足さずにマージされた PR の、終わった PR の中の割合。修正依頼は見ない。 */
  readonly mergedWithoutHumanCommits: Ratio;
  /** マージの後の CI の結果が決まったマージ(`passed` か `failed`)の中で、失敗したものの割合。CI がないもの(`none`)と、まだ決まっていないものは入れない。 */
  readonly postMergeCiFailures: Ratio;
  /** マージした PR のうち、そのタスクを原因のタスクとして結んだ不具合のタスクがあるものの割合。結んだ人とエージェントが足した分だけで、結んでいない不具合は数えない。 */
  readonly laterDefects: Ratio;
  /** 数えたマージの、人のコミットの合計。 */
  readonly humanCommitTotal: number;
  /** 終わった PR の、人の修正依頼の合計。実行を始めたものだけを数える。 */
  readonly humanChangeRequestTotal: number;
  /** 終わった PR の、レビューの指摘から始めた修正の合計。人の修正依頼とは別に数え、主な指標には入れない。 */
  readonly findingRevisionTotal: number;
  /** 終わった PR の、人が補足を渡して続けた回数の合計。 */
  readonly humanInputTotal: number;
  /** 人のコミットを数えられなかったマージの数。`mergedUntouched` と `mergedWithoutHumanCommits` の両方から外したもの。 */
  readonly uncountedMergeCount: number;
  readonly averageFixCount: number | null;
  readonly stoppedRuns: Ratio;
  readonly retryCount: number;
  readonly medianMsToPullRequest: number | null;
  /** 終わった PR が、確認待ちの状態で人を待った時間の中央値(ミリ秒)。 */
  readonly medianMsInReview: number | null;
  readonly costUsdPerMerge: number | null;
  readonly activeMsPerMerge: number | null;
  readonly reviews: ReviewMetrics;
  /** 内部エラーの件数。 */
  readonly internalErrors: RecordedCount;
  /** サーバーの予期しない停止の回数。止まった後の起動の時刻で期間に入れる。 */
  readonly unexpectedStops: RecordedCount;
  /** 作業の失敗か停止(`stoppedRuns` の分子)の、理由ごとの件数。 */
  readonly stopReasons: StopReasonMetrics;
  /** 内部エラー(`internalErrors`)の、場所と種類ごとの件数。 */
  readonly internalErrorGroups: InternalErrorGroups;
  /** 変更の要約の区分ごとの数字。 */
  readonly byChange: ChangeBreakdown;
  /** PR 前のレビューの数字。 */
  readonly prePrReviews: PrePrReviewMetrics;
  /** モデルごとの呼び出しの数字。 */
  readonly modelCalls: ModelCallMetrics;
  /** 差し戻しと修正依頼の、戻り方ごとの件数。 */
  readonly sendBacks: SendBackMetrics;
  /** 観点ごとの、レビューと監査の数字。 */
  readonly byAspect: AspectMetrics;
};

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function average(values: readonly number[]): number | null {
  return values.length === 0 ? null : sum(values) / values.length;
}

// 偶数の件数では、中央の2つの平均にする。
function median(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  if (upper === undefined) return null;
  // 偶数の件数なら、`lower` は必ずある。undefined を見るのは、添字の型が undefined を含むため。
  const lower = sorted[middle - 1];
  return sorted.length % 2 === 1 || lower === undefined
    ? upper
    : (lower + upper) / 2;
}

function perMerge(values: readonly number[], merges: number): number | null {
  return merges === 0 ? null : sum(values) / merges;
}

function closeReasonCounts(
  closed: readonly PullRequestOutcome[],
): Record<CloseReason | "unset", number> {
  const counts: Record<CloseReason | "unset", number> = {
    intent: 0,
    approach: 0,
    defect: 0,
    too_big: 0,
    other: 0,
    unset: 0,
  };
  for (const pullRequest of closed) {
    counts[pullRequest.closeReason ?? "unset"] += 1;
  }
  return counts;
}

/**
 * 1つの PR が、確認待ちの状態で人を待った時間を数える。
 *
 * 確認待ちの最初の行から、PR の終わりの行までの、確認待ちだった区間だけを足す。
 * 修正の実行が動いている間は、状態が確認待ちを離れるので入らない。
 * 修正の実行の途中で PR が終わったときは、最後の区間が離れた行で閉じていて、終わりまでの分は足さない。
 * 窓の端は、時刻ではなく行で決める。同じ時刻の、ほかの PR の行を入れないため。
 *
 * @param history タスクの状態の履歴。古い順(時刻、通し番号)に並べたもの。
 * @param reviewedId その PR で、確認待ちに移った最初の行の通し番号。
 * @param endId PR がマージされたか閉じられた行の通し番号。
 * @returns 確認待ちだった時間。どちらかの行が履歴にないか、順が逆なら null。
 */
export function inReviewMs(
  history: readonly StatusStep[],
  reviewedId: number,
  endId: number,
): number | null {
  const from = history.findIndex((step) => step.id === reviewedId);
  const end = history.findIndex((step) => step.id === endId);
  if (from < 0 || end < from) return null;
  const window = history.slice(from, end + 1);
  return sum(
    window.flatMap((step, index) => {
      const next = window[index + 1];
      return step.toStatus === "in_review" && next !== undefined
        ? [next.at - step.at]
        : [];
    }),
  );
}

function emptyOutcomeCounts(): Record<FindingOutcome, number> {
  return {
    fixed: 0,
    declined: 0,
    answered: 0,
    failed: 0,
    fixing: 0,
    undetermined: 0,
  };
}

// 渡した指摘を、結果ごと、印ごとに数える。状態の決め方は、画面の指摘の印と同じ(`judgeFindingFixOfOrigin`)。
function computeFindingOutcomes(
  findings: readonly HandedOffFinding[],
): FindingOutcomeMetrics {
  const counts = emptyOutcomeCounts();
  const countsByLabel: Record<FindingLabel, Record<FindingOutcome, number>> = {
    must: emptyOutcomeCounts(),
    nits: emptyOutcomeCounts(),
    imo: emptyOutcomeCounts(),
    q: emptyOutcomeCounts(),
  };
  for (const finding of findings) {
    const outcome: FindingOutcome =
      judgeFindingFixOfOrigin(finding.entries, () => finding.originExists)
        ?.status ?? "undetermined";
    counts[outcome] += 1;
    countsByLabel[finding.label][outcome] += 1;
  }
  return { handedOffCount: findings.length, counts, countsByLabel };
}

// 指摘について何か言えるレビューの、指摘の印の並び。
function labelListsOf(
  reviews: readonly ReviewOutcome[],
): (readonly FindingLabel[])[] {
  return reviews.flatMap((review) =>
    review.findingLabels === null ? [] : [review.findingLabels],
  );
}

// 指摘について何か言えるレビューの、指摘の印の並びから、指摘の件数と2つの割合を数える。
// PR のレビューと、PR 前のレビューが、同じ数え方を使う。
function findingTally(labelLists: readonly (readonly FindingLabel[])[]) {
  const findingCounts: Record<FindingLabel, number> = {
    must: 0,
    nits: 0,
    imo: 0,
    q: 0,
  };
  for (const label of FINDING_LABELS) {
    findingCounts[label] = sum(
      labelLists.map(
        (labels) => labels.filter((found) => found === label).length,
      ),
    );
  }
  return {
    findingCounts,
    findingTotal: sum(labelLists.map((labels) => labels.length)),
    withoutFindings: {
      numerator: labelLists.filter((labels) => labels.length === 0).length,
      denominator: labelLists.length,
    },
    withMust: {
      numerator: labelLists.filter((labels) => labels.includes("must")).length,
      denominator: labelLists.length,
    },
  };
}

// `must` の指摘を、確かめた深さごとに数える。
function countMustDepths(
  depths: readonly MustDepthKey[],
): Record<MustDepthKey, number> {
  const count = (key: MustDepthKey) =>
    depths.filter((depth) => depth === key).length;
  return {
    reproduced: count("reproduced"),
    traced: count("traced"),
    guessed: count("guessed"),
    unrecorded: count("unrecorded"),
  };
}

function reviewGroupMetrics(
  reviews: readonly ReviewOutcome[],
): ReviewGroupMetrics {
  const labelLists = labelListsOf(reviews);
  const { findingTotal, withMust } = findingTally(labelLists);
  return {
    count: reviews.length,
    costUsdPerReview: average(reviews.map((review) => review.costUsd)),
    findingTotal,
    findingReviewCount: labelLists.length,
    withMust,
  };
}

function computeReviewMetrics(
  reviews: readonly ReviewOutcome[],
  handedOffFindings: readonly HandedOffFinding[],
): ReviewMetrics {
  const executed = reviews.filter((review) => review.executed);
  const readOnly = reviews.filter((review) => !review.executed);
  const costOf = (group: readonly ReviewOutcome[]) =>
    average(group.map((review) => review.costUsd));
  const group = reviewGroupMetrics(reviews);
  const tally = findingTally(labelListsOf(reviews));
  return {
    count: group.count,
    executedCount: executed.length,
    readOnlyCount: readOnly.length,
    costUsdPerReview: group.costUsdPerReview,
    costUsdPerExecutedReview: costOf(executed),
    costUsdPerReadOnlyReview: costOf(readOnly),
    activeMsPerReview: average(reviews.map((review) => review.activeMs)),
    ...tally,
    mustDepthCounts: countMustDepths(
      reviews.flatMap((review) => review.mustDepths),
    ),
    findingOutcomes: computeFindingOutcomes(handedOffFindings),
  };
}

// PR の数字のうち、区分を分けても同じ決まりで数えるもの。主な指標の分母は、人のコミットを数えられなかったマージを除く。
function pullRequestGroupMetrics(
  pullRequests: readonly PullRequestOutcome[],
): PullRequestGroupMetrics {
  const merged = pullRequests.filter((pr) => pr.outcome === "merged");
  const closed = pullRequests.filter((pr) => pr.outcome === "closed");
  const counted = merged.filter((pr) => pr.humanCommitCount !== null);
  return {
    pullRequestCount: pullRequests.length,
    mergedCount: merged.length,
    mergedUntouched: {
      numerator: merged.filter(
        (pr) =>
          pr.humanCommitCount === 0 &&
          pr.humanChangeRequestCount === 0 &&
          pr.humanInputCount === 0,
      ).length,
      denominator: counted.length + closed.length,
    },
    laterDefects: {
      numerator: merged.filter((pr) => pr.hasLaterDefect).length,
      denominator: merged.length,
    },
    humanChangeRequestTotal: sum(
      pullRequests.map((pr) => pr.humanChangeRequestCount),
    ),
  };
}

function computeChangeBreakdown(
  pullRequests: readonly PullRequestOutcome[],
  reviews: readonly ReviewOutcome[],
): ChangeBreakdown {
  return {
    pullRequests: {
      bySize: mapChangeSizes((size) =>
        pullRequestGroupMetrics(
          pullRequests.filter(
            (pr) => changeSizeKeyOf(pr.changeSummary) === size,
          ),
        ),
      ),
      byFlag: mapChangeFlagGroups((group) =>
        pullRequestGroupMetrics(
          pullRequests.filter(
            (pr) => changeFlagGroupOf(pr.changeSummary) === group,
          ),
        ),
      ),
      byFlagKind: mapReviewFlagKinds((kind) =>
        pullRequestGroupMetrics(
          pullRequests.filter((pr) =>
            pr.changeSummary?.flags.some((flag) => flag.kind === kind),
          ),
        ),
      ),
      byRisk: mapRiskGroups((group) =>
        pullRequestGroupMetrics(
          pullRequests.filter((pr) => riskGroupOf(pr.riskTier) === group),
        ),
      ),
    },
    reviews: {
      bySize: mapChangeSizes((size) =>
        reviewGroupMetrics(
          reviews.filter(
            (review) => changeSizeKeyOf(review.changeSummary) === size,
          ),
        ),
      ),
    },
  };
}

// PR を作った実行の、PR 前のレビューの結果の区分。`must` の有無を言えないものは、レビューなしに入れる。
function prePrResultOf(records: readonly PrePrReviewRecord[]): PrePrResultKey {
  const labels = prePrFindingLabelsOfRun(records);
  if (labels === null) return "not_reviewed";
  return labels.includes("must") ? "with_must" : "without_must";
}

function computeAgreement(
  pairs: readonly PrePrReviewPair[],
): PrePrReviewAgreement {
  const counted = pairs.flatMap(({ pre, post }) =>
    pre === null || post === null
      ? []
      : [{ pre: pre.includes("must"), post: post.includes("must") }],
  );
  const count = (pre: boolean, post: boolean) =>
    counted.filter((pair) => pair.pre === pre && pair.post === post).length;
  return {
    pairCount: counted.length,
    bothMust: count(true, true),
    preOnlyMust: count(true, false),
    postOnlyMust: count(false, true),
    neitherMust: count(false, false),
  };
}

function computePrePrReviewMetrics(
  input: PrePrReviewInput,
  pullRequests: readonly PullRequestOutcome[],
): PrePrReviewMetrics {
  const outcomeCounts = { reviewed: 0, failed: 0, skipped: 0 };
  const failureReasonCounts: Record<PrePrReviewFailureReason, number> = {
    diff_unreadable: 0,
    budget_cap: 0,
    time_cap: 0,
    run_budget: 0,
    run_time: 0,
    run_limit: 0,
    extension_mismatch: 0,
    agent_error: 0,
    no_report: 0,
    unreadable_record: 0,
  };
  const skipReasonCounts: Record<PrePrReviewSkipReason, number> = {
    empty_diff: 0,
    budget_short: 0,
    time_short: 0,
  };
  const reviewed = input.records.flatMap((record) =>
    record.outcome === "reviewed" ? [record] : [],
  );
  const labelLists = reviewed.flatMap((record) =>
    record.findingLabels === null ? [] : [record.findingLabels],
  );
  for (const record of input.records) {
    outcomeCounts[record.outcome] += 1;
    if (record.outcome === "failed") failureReasonCounts[record.reason] += 1;
    if (record.outcome === "skipped") skipReasonCounts[record.reason] += 1;
  }
  const recordsOfRun = prePrRecordsByRun(input.atPullRequests);
  const groupOf = (key: PrePrResultKey) =>
    pullRequestGroupMetrics(
      pullRequests.filter(
        (pr) => prePrResultOf(recordsOfRun.get(pr.runId) ?? []) === key,
      ),
    );
  return {
    outcomeCounts,
    failureReasonCounts,
    skipReasonCounts,
    costUsdPerReview: average(reviewed.map((record) => record.costUsd)),
    ...findingTally(labelLists),
    mustDepthCounts: countMustDepths(
      reviewed.flatMap((record) => record.mustDepths),
    ),
    byResult: {
      with_must: groupOf("with_must"),
      without_must: groupOf("without_must"),
      not_reviewed: groupOf("not_reviewed"),
    },
    agreement: computeAgreement(input.pairs),
  };
}

/**
 * 区切りごとの数字に入る分の、期間の数字を計算する。
 *
 * 主な指標の分母は、マージされた PR と閉じられた PR の合計である。開いている PR は入れない。
 * 人のコミットの数が null のマージは、分母と分子の両方から外す。閉じた PR は数えないので、null でも分母に入れる。
 * 人がコミットも修正依頼も足さずにマージされた PR の割合(`mergedUntouched`)は、同じ分母を使い、
 * 分子には、人のコミットが 0 で、実行を始めた修正依頼も、人の補足で続けた入力待ちも 0 のマージだけを入れる。
 * 修正依頼と、人が補足を渡して続けた回数の合計は、マージと閉じた PR のすべてを足す。
 * マージ後の CI が失敗した割合(`postMergeCiFailures`)は、CI の結果が `passed` か `failed` のマージを分母にし、`failed` を分子にする。
 * 失敗の後に CI を流し直して通ったマージは、見張りが `passed` に書き換えるので、成功に数える。
 * 見張りが結果を書くたびに、期間の数字が変わりうる。
 * 後から不具合が見つかった割合(`laterDefects`)は、マージした PR を分母にし、不具合のタスクが結んであるタスクのマージを分子にする。不具合のタスクを結ぶたびに、期間の数字が変わる。
 * 止まった割合は、期間の中に始めた実行のうち、失敗したものと、ファクトリーが一時停止にしたことがあるものの割合である。
 * マージ1件あたりの費用と時間は、マージされたタスクのすべての実行の合計を、マージの数で割る。
 * レビューの数字は、PR の数字とは別に、報告を残したレビューの実行だけで数える。指摘の割合の分母には、指摘について何も言えないレビューを入れない。
 * 渡した指摘のその後(`findingOutcomes`)は、渡した指摘の件数を分母にして使う。状態を言えない指摘も、件数に入れる。
 * 期間だけの欄(`PeriodOnlyMetric`)は、ここでは数えない(`computeMetrics`)。
 *
 * @param input 記録から読んだもの。`series` の範囲で読んだものでよい。
 * @returns 区切りごとの数字に入る数字。
 */
export function computeSeriesMetrics(input: MetricsInput): SeriesMetrics {
  const merged = input.pullRequests.filter((pr) => pr.outcome === "merged");
  const closed = input.pullRequests.filter((pr) => pr.outcome === "closed");
  const counts = merged.flatMap((pr) =>
    pr.humanCommitCount === null ? [] : [pr.humanCommitCount],
  );
  const denominator = counts.length + closed.length;
  const group = pullRequestGroupMetrics(input.pullRequests);
  return {
    pullRequestCount: group.pullRequestCount,
    mergedCount: group.mergedCount,
    closedCount: closed.length,
    closeReasonCounts: closeReasonCounts(closed),
    mergedUntouched: group.mergedUntouched,
    mergedWithoutHumanCommits: {
      numerator: counts.filter((count) => count === 0).length,
      denominator,
    },
    postMergeCiFailures: {
      numerator: merged.filter((pr) => pr.postMergeCi === "failed").length,
      denominator: merged.filter(
        (pr) => pr.postMergeCi === "passed" || pr.postMergeCi === "failed",
      ).length,
    },
    laterDefects: group.laterDefects,
    humanCommitTotal: sum(counts),
    humanChangeRequestTotal: group.humanChangeRequestTotal,
    findingRevisionTotal: sum(
      input.pullRequests.map((pr) => pr.findingRevisionCount),
    ),
    humanInputTotal: sum(input.pullRequests.map((pr) => pr.humanInputCount)),
    uncountedMergeCount: merged.length - counts.length,
    averageFixCount: average(input.pullRequests.map((pr) => pr.fixCount)),
    stoppedRuns: {
      numerator: input.startedRuns.filter(isStoppedRun).length,
      denominator: input.startedRuns.length,
    },
    retryCount: input.retryCount,
    medianMsToPullRequest: median(
      input.pullRequests.flatMap((pr) =>
        pr.reviewedAt === null ? [] : [pr.reviewedAt - pr.createdAt],
      ),
    ),
    medianMsInReview: median(
      input.pullRequests.flatMap((pr) =>
        pr.inReviewMs === null ? [] : [pr.inReviewMs],
      ),
    ),
    costUsdPerMerge: perMerge(
      input.mergedItemRuns.map((run) => run.costUsd),
      merged.length,
    ),
    activeMsPerMerge: perMerge(
      input.mergedItemRuns.map((run) => run.activeMs),
      merged.length,
    ),
    reviews: computeReviewMetrics(input.reviews, input.handedOffFindings),
    ...computeFailureCounts(input.failures),
  };
}

// 費用の高い順、同じなら依頼の多い順、同じなら名前の順に並べる。名前のない行は、最後に置く。
// 費用を持たない行は、0 と同じに見る。名前は、送り手が書いた文字の並びなので、ロケールを使わず、文字の並びで比べる。
function compareModelCalls(a: ModelCallRow, b: ModelCallRow): number {
  if ((a.model === null) !== (b.model === null))
    return a.model === null ? 1 : -1;
  const cost = (b.costUsdMicros ?? 0) - (a.costUsdMicros ?? 0);
  if (cost !== 0) return cost;
  if (b.requests !== a.requests) return b.requests - a.requests;
  return compareNames(a.model, b.model);
}

// 組は、モデルの行と同じ順に並べ、すべて同じなら、effort の名前の順にする。
function compareModelEffortCalls(
  a: ModelEffortCallRow,
  b: ModelEffortCallRow,
): number {
  return compareModelCalls(a, b) || compareNames(a.effort, b.effort);
}

// 名前の文字の並びで比べる。ない名前は、後ろに置く。
function compareNames(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

function toUsd(micros: number | null): number | null {
  return micros === null ? null : micros / 1e6;
}

// 上限までの行を残し、残りを1つにまとめる。まとめた分は、読まなかった行も入るよう、全体の合計から残した行を引いて決める。
function foldCalls<Row extends ModelCallRow>(
  rows: readonly Row[],
  compare: (a: Row, b: Row) => number,
  rowCount: number,
  totals: ModelCallTotals,
) {
  const kept = [...rows].sort(compare).slice(0, MODEL_CALL_ROWS);
  return {
    kept,
    others:
      rowCount <= kept.length
        ? null
        : {
            count: rowCount - kept.length,
            requests: totals.requests - sum(kept.map((row) => row.requests)),
            failures: totals.failures - sum(kept.map((row) => row.failures)),
            costUsd: toUsd(
              totals.costUsdMicros === null
                ? null
                : totals.costUsdMicros -
                    sum(kept.map((row) => row.costUsdMicros ?? 0)),
            ),
          },
  };
}

function modelCallsByEffort(
  input: ModelCallsInput,
): ModelCallMetrics["byEffort"] {
  const { kept, others } = foldCalls(
    input.byEffort,
    compareModelEffortCalls,
    input.totals.groups,
    input.totals,
  );
  return {
    rows: kept.map((row) => ({
      model: row.model,
      effort: row.effort,
      requests: row.requests,
      failures: row.failures,
      costUsd: toUsd(row.costUsdMicros),
    })),
    others:
      others === null
        ? null
        : {
            groups: others.count,
            requests: others.requests,
            failures: others.failures,
            costUsd: others.costUsd,
          },
  };
}

function computeModelCalls(input: ModelCallsInput): ModelCallMetrics {
  const { kept, others } = foldCalls(
    input.models,
    compareModelCalls,
    input.totals.models,
    input.totals,
  );
  return {
    launches: input.launches,
    launchesWithRecords: input.launchesWithRecords,
    models: kept.map((row) => ({
      model: row.model,
      requests: row.requests,
      failures: row.failures,
      costUsd: toUsd(row.costUsdMicros),
    })),
    others:
      others === null
        ? null
        : {
            models: others.count,
            requests: others.requests,
            failures: others.failures,
            costUsd: others.costUsd,
          },
    byEffort: modelCallsByEffort(input),
  };
}

/**
 * 期間の数字を計算する。
 *
 * 区切りごとの数字に入る分(`computeSeriesMetrics`)に、期間だけの欄(`PeriodOnlyMetric`)を足す。
 * 変更の要約の区分は、区分ごとに、上と同じ決まりで数える。要約のない PR とレビューは `unrecorded` に入れる。
 * PR 前のレビューの件数と費用と指摘は、PR のレビューと同じ数え方で、記録した時刻で期間に入れる。
 * PR を分ける区分は、PR の数字と同じ時刻と決まりで数える。PR 前と PR 後のレビューの突き合わせは、PR 後のレビューを始めた時刻で期間に入れる。
 * モデルごとの呼び出しは、実行の費用の数字とは別の出どころなので、混ぜずに、並べ替えて米ドルにするだけである。
 * 差し戻しは、戻り方ごとに数え、比べるための分母を添える(`computeSendBacks`)。
 *
 * @param input 記録から読んだもの。`full` の範囲で読んだもの。
 * @returns 期間の数字。
 */
export function computeMetrics(input: MetricsInput): Metrics {
  return {
    ...computeSeriesMetrics(input),
    byChange: computeChangeBreakdown(input.pullRequests, input.reviews),
    prePrReviews: computePrePrReviewMetrics(
      input.prePrReviews,
      input.pullRequests,
    ),
    modelCalls: computeModelCalls(input.modelCalls),
    sendBacks: computeSendBacks(input.sendBacks),
    byAspect: computeAspectMetrics({
      prePrReviews: input.prePrReviews.records.flatMap((record) =>
        record.outcome === "reviewed" && record.aspectReading !== null
          ? [record.aspectReading]
          : [],
      ),
      reviews: input.reviews.flatMap(({ aspectReading }) =>
        aspectReading === null ? [] : [aspectReading],
      ),
      audits: input.auditAspects,
      dropped: input.droppedAspects,
    }),
    stopReasons: computeStopReasons(input.startedRuns),
    internalErrorGroups: groupInternalErrors(
      input.failures.internalErrors.counts,
    ),
  };
}

/**
 * 期間の数字から、区切りごとの数字に入れる分だけを取り出す。
 *
 * @param metrics 期間の数字。
 * @returns 期間だけの欄(`PeriodOnlyMetric`)を除いた数字。
 */
export function toSeriesMetrics(metrics: Metrics): SeriesMetrics {
  const {
    byChange: _byChange,
    prePrReviews: _prePrReviews,
    modelCalls: _modelCalls,
    sendBacks: _sendBacks,
    byAspect: _byAspect,
    stopReasons: _stopReasons,
    internalErrorGroups: _internalErrorGroups,
    ...series
  } = metrics;
  return series;
}
