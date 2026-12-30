import type { Run } from "@/shared/api-types";
import { limitPlaceText } from "@/shared/limit-place-text";
import { REVIEW_FINDING_LABEL_TEXT } from "@/shared/review-report-text";

/** 実行の PR 前のレビューの記録1件。API の実行の `prePrReviews` である。 */
export type PrePrReviewView = Run["prePrReviews"][number];

/** 直せなかった(`unfixed`)指摘の状態の表示名。指摘の直し方の状態(`FINDING_FIX_LABELS`)にない、PR 前のレビューだけの状態である。 */
export const PRE_PR_UNFIXED_LABEL = "未修正";

/** 起きるかを確かめられずに残した指摘の表示名。PR の本文の「未確認の懸念」と同じ言葉である。 */
export const PRE_PR_UNCONFIRMED_LABEL = "未確認の懸念";

/** 直した指摘と、直せなかった指摘と、確かめられなかった指摘の下に出す、文の見出し。見送りと回答の見出しは、`FINDING_REPLY_LABELS` にある。 */
export const PRE_PR_FINDING_REPLY_LABELS = {
  fixed: "直した内容",
  unfixed: "直せなかった理由",
  unconfirmed: "確認できなかった理由",
} as const;

/** PR 前のレビューの指摘を直した結果。記録に、直しの記録がなければ null。 */
type PrePrFixView = NonNullable<PrePrReviewView["fix"]>;

/** 指摘を直した結果のうち、画面と `afktory show` が言葉にするもの。読むだけの形で受ける。 */
type PrePrFixInput = {
  readonly reason: PrePrFixView["reason"];
  readonly findings: readonly {
    readonly status: PrePrFixView["findings"][number]["status"];
    readonly reply: string | null;
  }[];
} | null;

/**
 * 画面が、指摘の横に出す、指摘1件の扱い。
 *
 * `reply` は、いつも文を持つ。エージェントが書いた理由か、直せなかった(`unfixed`)ときの、ファクトリーが決めた理由である。
 */
export type PrePrFindingFix = {
  readonly status: PrePrFixView["findings"][number]["status"];
  readonly reply: string;
};

/** PR 前のレビューの名前。画面と `afktory show` が、同じ言葉を使う。 */
export const PRE_PR_REVIEW_LABEL = "PR 前のレビュー";

/** PR 前のレビューの、パスのない指摘の場所の言葉。まだ PR がないので、「PR 全体」とは言わない。 */
export const PRE_PR_REVIEW_WHOLE_TEXT = "変更全体";

/**
 * 設定が切れていたのに、レビューの対象にした理由ごとの言葉。理由は、サーバーの `PRE_PR_REVIEW_FORCED_REASONS`(src/server/domain/pre-pr-review.ts)と同じである。
 *
 * 見送りと失敗の記録にも付くので、「実施」とは言わず、「対象」と言う。画面と `afktory show` は、`prePrReviewResultWithNote` で、同じ言葉を使う。
 * 理由が増えたら、型検査が言葉を足すまで通らない。
 */
const FORCED_TEXTS = {
  caution: "注意が必要な変更を含むため対象（設定は無効）",
  size: "変更が大きいため対象（設定は無効）",
  requirements: "受け入れ条件があるため対象（設定は無効）",
} as const satisfies Record<
  NonNullable<PrePrReviewView["forcedReason"]>,
  string
>;

// 見送りと失敗の理由の文。サーバーの理由の値(`src/server/domain/pre-pr-review.ts`)ごとに持つ。値が増えたら、型検査が文を足すまで通らない。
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
  unreadable_record: "保存した報告を読み込めなかったため",
} as const satisfies Record<NonNullable<PrePrReviewView["reason"]>, string>;

/**
 * 直し全体の、コミットを残さなかった理由の文。理由は、サーバーの `PRE_PR_FIX_STOP_REASONS`(src/server/domain/pre-pr-review-fix.ts)と同じである。
 *
 * 画面と `afktory show` が、直せなかった指摘の理由に使う。理由が増えたら、型検査が文を足すまで通らない。
 */
const FIX_REASON_TEXTS = {
  budget_short: "1回の実行の残りの金額が足りず、直しを始められなかったため",
  time_short: "1回の実行の残りの時間が足りず、直しを始められなかったため",
  budget_cap: "直しの金額の上限に達したため",
  time_cap: "直しの時間の上限に達したため",
  run_budget: "1回の実行の金額の上限に達したため",
  run_time: "1回の実行の時間の上限に達したため",
  run_limit: "実行の上限に達したため",
  agent_error: "エージェントの起動が終わらなかったため",
  no_answer: "決まった形の回答が得られなかったため",
  not_committed: "直したと回答したが、コミットがなかったため",
  verification_failed: "直そうとしたが、検証が通らなかったため",
  ci_files: "直しが CI のファイルを変えたため",
  leak: "直しのコミットに秘密の値があったか、走査できなかったため",
  branch_moved: "直しがブランチを動かしたため",
  interrupted: "直しの途中で止まったため",
  unreadable_record: "保存した記録を読み込めなかったため",
} as const satisfies Record<NonNullable<PrePrFixView["reason"]>, string>;

/** 直せなかった指摘の理由が、記録に残っていないときの文。記録が読み込めた限り、起きない。 */
const NO_FIX_REASON_TEXT = "理由が記録されていないため";

/**
 * 指摘ごとの扱いを、画面が指摘の横に出す形にする。
 *
 * 直せなかった(`unfixed`)指摘の理由は、直し全体の理由から、決まった文で言う。
 * 報告の指摘より、扱いが少ないとき(読み戻せなかった記録)は、足りない指摘に扱いを出さない。
 *
 * @param fix 指摘を直した結果。直しの記録がなければ null。
 * @returns 報告の指摘と同じ並びの、扱い。直しの記録がなければ空。
 */
export function prePrFindingFixes(
  fix: PrePrFixInput,
): readonly PrePrFindingFix[] {
  if (fix === null) return [];
  return fix.findings.map((finding) => ({
    status: finding.status,
    reply:
      finding.reply ??
      (fix.reason === null ? NO_FIX_REASON_TEXT : FIX_REASON_TEXTS[fix.reason]),
  }));
}

/**
 * 直した結果を、画面と `afktory show` が書く、件数の句にする。
 *
 * 直した件数、直していない件数、答えた件数を、0件でないものだけ言う。
 * 見送った指摘と、確かめられなかった指摘と、直せなかった指摘は、直していない件数に数える。
 * 直しは、指摘が1件以上あるときだけ行うので、指摘ごとの扱いがあれば、どれかは0件でない。
 *
 * @param fix 指摘を直した結果。
 * @returns 件数の句。直しの記録がないときと、指摘ごとの扱いが空のとき(読み込めなかった記録)は null。
 */
export function prePrFixCountText(fix: PrePrFixInput): string | null {
  if (fix === null) return null;
  const count = (statuses: readonly PrePrFindingFix["status"][]) =>
    fix.findings.filter((finding) => statuses.includes(finding.status)).length;
  const parts = [
    ["直した", count(["fixed"])],
    ["直していない", count(["declined", "unconfirmed", "unfixed"])],
    ["回答した", count(["answered"])],
  ] as const;
  const said = parts
    .filter(([, number]) => number > 0)
    .map(([label, number]) => `${label}${number}件`);
  return said.length === 0 ? null : said.join("、");
}

function prePrReviewReasonText(
  reason: NonNullable<PrePrReviewView["reason"]>,
): string {
  return REASON_TEXTS[reason];
}

/**
 * PR 前のレビューの結果を、名前なしの1つの句にする。
 *
 * レビューしたときは、指摘の数と、直す必要のある指摘(`must`)の数を言う。指摘がなければ「指摘なし」である。
 * 長さか件数の上限で省いた分があるときは、「以上」を付ける。省いた分に、指摘があるかもしれないため。
 * 見送ったときと、終えられなかったときは、その結果と理由を言う。指摘の文と概要は、ここに入れない。エージェントが書いた文である。
 *
 * @param review 記録の、結果と、理由と、報告。
 */
export function prePrReviewResultText(
  review: Pick<PrePrReviewView, "outcome" | "reason" | "report">,
): string {
  if (review.outcome === "reviewed" && review.report !== null) {
    const { findings, truncated } = review.report;
    if (findings.length === 0 && !truncated) return "指摘なし";
    const musts = findings.filter((finding) => finding.label === "must").length;
    const count = `指摘${findings.length}件${truncated ? "以上" : ""}`;
    return musts === 0
      ? count
      : `${count}（${REVIEW_FINDING_LABEL_TEXT.must} ${musts}）`;
  }
  const name = review.outcome === "skipped" ? "見送り" : "失敗";
  return review.reason === null
    ? name
    : `${name}（${prePrReviewReasonText(review.reason)}）`;
}

/**
 * PR 前のレビューの結果の句に、設定が切れていたのに対象にした理由を添える。
 *
 * 理由を持つ記録(`forcedReason`)は、結果の後ろに「 · 」で続けて、理由の言葉(`FORCED_TEXTS`)を添える。
 * 指摘を直した結果(`fix`)を持つ記録は、その後ろに「 · 」で続けて、件数の句(`prePrFixCountText`)を添える。
 * 画面(`prePrReviewLine`)と `afktory show` が、この関数で同じ句を作る。
 *
 * @param review 記録の、結果と、理由と、報告と、対象にした理由。
 */
export function prePrReviewResultWithNote(
  review: Pick<
    PrePrReviewView,
    "outcome" | "reason" | "report" | "forcedReason"
  > & { readonly fix: PrePrFixInput },
): string {
  const result = prePrReviewResultText(review);
  const notes = [
    ...(review.forcedReason === null
      ? []
      : [FORCED_TEXTS[review.forcedReason]]),
    ...[prePrFixCountText(review.fix)].filter((text) => text !== null),
  ];
  return [result, ...notes].join(" · ");
}

/**
 * PR 前のレビューの結果を、名前を付けた1行にする。
 *
 * @param review 記録の、結果と、理由と、報告と、対象にした理由。
 * @returns 名前、「: 」、結果の句(`prePrReviewResultWithNote`)の順の1行。
 */
export function prePrReviewLine(
  review: Pick<
    PrePrReviewView,
    "outcome" | "reason" | "report" | "forcedReason"
  > & { readonly fix: PrePrFixInput },
): string {
  return `${PRE_PR_REVIEW_LABEL}: ${prePrReviewResultWithNote(review)}`;
}

/**
 * PR 前のレビューか、その指摘の直しが、上限のために終わらなかったか見送ったときの、その上限を変えられる場所の文。
 *
 * レビューが終わらなければ、直しは始まらないので、多くても1つである。指摘ごとには繰り返さず、レビューに1回だけ添える。
 *
 * @param review 記録の、理由と、指摘を直した結果。
 * @returns 場所の文。上限の理由でなければ undefined。
 */
export function prePrReviewLimitPlaceText(
  review: Pick<PrePrReviewView, "reason"> & { readonly fix: PrePrFixInput },
): string | undefined {
  return limitPlaceText(review.reason ?? review.fix?.reason);
}
