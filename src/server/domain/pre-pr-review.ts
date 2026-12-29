import { isOneOf } from "@/server/domain/is-one-of";
import type {
  FindingLabel,
  ReviewReport,
} from "@/server/domain/pull-request-review";
import {
  lesserLimit,
  LIMIT_STOP_REASONS,
  type RunLeft,
  shortageOf,
  type StageLimit,
} from "@/server/domain/stage-cap";

/** PR 前のレビューの結果の値。レビューした(`reviewed`)、レビューを終えられなかった(`failed`)、レビューしなかった(`skipped`)。 */
export const PRE_PR_REVIEW_OUTCOMES = [
  "reviewed",
  "failed",
  "skipped",
] as const;

/**
 * レビューしなかった理由の値。
 *
 * - `empty_diff`: 差分が空
 * - `budget_short`: 実行の金額の残りが、レビューの上限と、PR の文を書かせる分の予備に足りない
 * - `time_short`: 実行の時間の残りが、同じく足りない
 */
export const PRE_PR_REVIEW_SKIP_REASONS = [
  "empty_diff",
  "budget_short",
  "time_short",
] as const;

/**
 * レビューを終えられなかった理由の値。
 *
 * - `diff_unreadable`: レビューに渡す差分を読めなかった
 * - `budget_cap`、`time_cap`、`run_budget`、`run_time`、`run_limit`: 上限に届いた(`LIMIT_STOP_REASONS`)
 * - `extension_mismatch`: 書いた拡張のファイルが、書いた後に変わっていた(起動の前の確かめ)。主のセッションの次の起動も、同じ確かめをする
 * - `agent_error`: エージェントの起動が、上限のほかの理由で終わらなかった
 * - `no_report`: 決まった形の報告を、2回頼んでも得られなかった
 * - `unreadable_record`: 保存した報告を読み戻せなかった。書き込むのは、一時停止の後に、終えたはずのいつもの読み手の記録を読み戻せなかったときだけである
 */
export const PRE_PR_REVIEW_FAILURE_REASONS = [
  "diff_unreadable",
  ...LIMIT_STOP_REASONS,
  "extension_mismatch",
  "agent_error",
  "no_report",
  "unreadable_record",
] as const;

/**
 * 設定の「PR 前のレビュー」が切れていたのに、レビューの対象にした理由の値。
 *
 * - `caution`: 注意が必要な変更を含んだ(`hasCaution`)
 * - `size`: 大きい変更だった(`isLargeChange`)
 * - `requirements`: 人が承認した要件の、受け入れ条件があった
 *
 * いくつかに当たるときは、この並びの先のものにする。
 */
export const PRE_PR_REVIEW_FORCED_REASONS = [
  "caution",
  "size",
  "requirements",
] as const;

/** PR 前のレビューの、見送りと失敗の理由の値。 */
export const PRE_PR_REVIEW_REASONS = [
  ...PRE_PR_REVIEW_SKIP_REASONS,
  ...PRE_PR_REVIEW_FAILURE_REASONS,
] as const;

/** 設定が切れていたのに、レビューの対象にした理由。 */
export type PrePrReviewForcedReason =
  (typeof PRE_PR_REVIEW_FORCED_REASONS)[number];

/** 値が `PrePrReviewForcedReason` かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isPrePrReviewForcedReason(
  value: string | null,
): value is PrePrReviewForcedReason {
  return isOneOf(PRE_PR_REVIEW_FORCED_REASONS, value);
}

/** レビューしなかった理由。 */
export type PrePrReviewSkipReason = (typeof PRE_PR_REVIEW_SKIP_REASONS)[number];

/** レビューを終えられなかった理由。 */
export type PrePrReviewFailureReason =
  (typeof PRE_PR_REVIEW_FAILURE_REASONS)[number];

/** 値が `PrePrReviewSkipReason` かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isPrePrReviewSkipReason(
  value: string | null,
): value is PrePrReviewSkipReason {
  return isOneOf(PRE_PR_REVIEW_SKIP_REASONS, value);
}

/** 値が `PrePrReviewFailureReason` かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isPrePrReviewFailureReason(
  value: string | null,
): value is PrePrReviewFailureReason {
  return isOneOf(PRE_PR_REVIEW_FAILURE_REASONS, value);
}

// 見送りと失敗の理由の文。`src/shared/pre-pr-review-text.ts` と同じ理由を、別の形で持つ。
// 層の決まりで、server は shared を import できず、共有できない。理由を足すときは、両方に足す(網羅は、型が確かめる)。
// 文の食い違いは、`src/shared/pre-pr-review-server-parity.small.test.ts` が見つける。
// 読み戻せなかった記録(`unreadable_record`)は、理由が分からないので、ここにない。何と書くかは、使う側が決める。
const REASON_TEXTS = {
  empty_diff: "変更がなかったため",
  budget_short: "1回の実行の残りの金額が足りなかったため",
  time_short: "1回の実行の残りの時間が足りなかったため",
  diff_unreadable: "変更の差分を読めなかったため",
  budget_cap: "レビューの金額の上限に達したため",
  time_cap: "レビューの時間の上限に達したため",
  run_budget: "1回の実行の金額の上限に達したため",
  run_time: "1回の実行の時間の上限に達したため",
  run_limit: "実行の上限に達したため",
  extension_mismatch: "拡張のファイルが書いた後に変わっていたため",
  agent_error: "エージェントの起動が終わらなかったため",
  no_report: "決まった形の報告が得られなかったため",
} as const satisfies Record<KnownReason, string>;

// 文を持つ理由。
type KnownReason = Exclude<
  PrePrReviewSkipReason | PrePrReviewFailureReason,
  "unreadable_record"
>;

/**
 * 見送りと失敗の理由の文。監査の背景と、PR の本文の記録が使う。
 *
 * @param reason 理由。読み戻せなかった記録(`unreadable_record`)は、呼ぶ側が先に分ける。
 * @returns 「〜ため」で終わる、決まった文。エラーの文と、エージェントの文は入らない。
 */
export function prePrReviewReasonText(reason: KnownReason): string {
  return REASON_TEXTS[reason];
}

/**
 * PR 前のレビューの読み手1人の、金額と時間の上限の既定と、予備。上限は設定で変えられる(`stage-limits.ts`)。予備は設定にしない。
 *
 * - `capUsd` と `capMs`: 読み手1人のセッションに掛ける上限。どの読み手も同じで、実行の上限の内側で効く。金額は、effort を `xhigh` にしたレビューが途中で止まらない額にする(過去の5件の変更を読ませると、2.1米ドルから3.4米ドルだった)
 * - `leastUsd`: 実行の残りがこれと予備に足りなければ、レビューしない。上限と同じ額にすると、浅い effort でも読める残りで、レビューを見送るため
 * - `reserveUsd` と `reserveMs`: レビューの後に、PR の題と本文を書かせる分として、実行の残りに取っておく
 */
export const PRE_PR_REVIEW_LIMITS = {
  capUsd: 4,
  leastUsd: 2,
  capMs: 10 * 60_000,
  reserveUsd: 0.5,
  reserveMs: 5 * 60_000,
} as const;

/**
 * レビューを始めるのに要る金額と時間。後の予備は含まない。
 *
 * 効いている上限が、始めるのに要る額より小さければ、その上限である。上限を上げても、増えない。
 *
 * @param limit 読み手1人の、効いている上限。
 */
export function prePrReviewNeed(limit: StageLimit): StageLimit {
  const { leastUsd, capMs } = PRE_PR_REVIEW_LIMITS;
  return lesserLimit(limit, { capUsd: leastUsd, capMs });
}

/**
 * PR 前のレビューを見送る理由を決める。
 *
 * 見送らないなら、レビューを頼む。理由が複数あるときは、差分、金額、時間の順に1つを返す。
 *
 * @param input `empty` は、レビューする差分が空か。`left` は、実行の金額と時間の残り。`limit` は、読み手1人の、効いている上限。
 * @returns 見送る理由。見送らないなら undefined。
 */
export function prePrReviewSkipReason(input: {
  readonly empty: boolean;
  readonly left: RunLeft;
  readonly limit: StageLimit;
}): PrePrReviewSkipReason | undefined {
  if (input.empty) return "empty_diff";
  return shortageOf(
    input.left,
    [prePrReviewNeed(input.limit)],
    PRE_PR_REVIEW_LIMITS,
  );
}

/** PR 前のレビューの記録のうち、結果によらない欄。 */
type PrePrReviewBase = {
  readonly runId: string;
  /** レビューした、検証済みのコミット。 */
  readonly headSha: string;
  /** このレビューが使った金額(米ドル)。役割の合計から、前の記録の合計を引いた値で、前の入口が途中で止まって記録を書かなかった分も含む。見送ったときは 0。 */
  readonly costUsd: number;
  /** このレビューが使った時間(ミリ秒)。見送ったときは 0。 */
  readonly activeMs: number;
  /**
   * このレビューの読む起動が、作業のフォルダの外を読んだ数。自分の patch のファイルは数えない。
   * 確かめて、ログに残すだけで、画面には出さない。見送ったときと、読む起動がなかったときは 0。
   */
  readonly outsideReadCount: number;
  /**
   * 設定の「PR 前のレビュー」が切れていたのに、対象にした理由。対象にしたのが設定のためなら null。
   * 設定が入っているときは、ほかの理由に当たっても null である。設定が理由だからである。
   * 見送ったときと、終えられなかったときも、対象にしたなら理由を持つ。
   */
  readonly forcedReason: PrePrReviewForcedReason | null;
  /**
   * 設計で分けたサブタスクのうち、最後にレビューに着いたサブタスクか。省くと、違う。
   *
   * ほかのサブタスクの変更と合わせて見るのは、このサブタスクのレビューだけである。終えていなければ、合わせた確かめは、どのサブタスクでも行っていない。
   */
  readonly lastChild?: boolean;
  readonly createdAt: Date;
};

/**
 * PR 前のレビューの記録。実行ごと、検証済みのコミットごとに1件である。
 *
 * レビューした(`reviewed`)ときだけ、報告を持つ。報告の方式は読むだけ、コードは動かしていない。
 */
export type PrePrReview = PrePrReviewBase &
  (
    | {
        readonly outcome: "reviewed";
        readonly reason: null;
        readonly report: ReviewReport;
      }
    | {
        readonly outcome: "failed";
        readonly reason: PrePrReviewFailureReason;
        readonly report: null;
      }
    | {
        readonly outcome: "skipped";
        readonly reason: PrePrReviewSkipReason;
        readonly report: null;
      }
  );

/**
 * 報告の指摘を、印ごとに数える。指摘の文は、含めない。
 *
 * @param report レビュー報告。
 * @returns 印ごとの件数。指摘のない印は 0。
 */
export function findingCountsOf(
  report: Pick<ReviewReport, "findings">,
): Readonly<Record<FindingLabel, number>> {
  const count = (label: FindingLabel) =>
    report.findings.filter((finding) => finding.label === label).length;
  return {
    must: count("must"),
    nits: count("nits"),
    imo: count("imo"),
    q: count("q"),
  };
}
