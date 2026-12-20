import type {
  PrePrReview,
  PrePrReviewFailureReason,
  PrePrReviewSkipReason,
} from "@/server/domain/pre-pr-review";
import {
  fixCountText,
  type PrePrFixStopReason,
  type PrePrReviewFix,
} from "@/server/domain/pre-pr-review-fix";
import {
  completedFindingCount,
  type ReviewFinding,
} from "@/server/domain/pull-request-review";

/**
 * PR 前のレビューの指摘の扱い。直しの記録から分かる範囲だけを持つ。
 *
 * - `fixed`、`declined`、`answered`: エージェントが答えた扱いと、その理由。理由は、エージェントが書いた文である
 * - `unfixed`: 直せなかった。理由は、直し全体がコミットを残さなかった理由で、記録がなければ null
 * - `no_fix_record`: その検証済みのコミットの、直しの記録がない
 * - `fix_unfinished`: 直しを始めた記録だけがあり、終えた記録がない
 * - `fix_unreadable`: 直しの記録を読み戻せず、この指摘の扱いを読めない。扱いが決まったようには見せない
 */
export type PrePrFindingHandling =
  | { readonly kind: "fixed" | "declined" | "answered"; readonly reply: string }
  | { readonly kind: "unfixed"; readonly reason: PrePrFixStopReason | null }
  | { readonly kind: "no_fix_record" }
  | { readonly kind: "fix_unfinished" }
  | { readonly kind: "fix_unreadable" };

/** 監査の頼みに載せる、PR 前のレビューの指摘1件。報告の指摘と、直しの記録から分かる扱いである。 */
export type PrePrAuditFinding = Omit<ReviewFinding, "checked"> & {
  readonly review: "pre_pr";
  /** PR 前のレビューの記録の何件目か。1 から数え、古いほうが小さい。見送りと失敗の記録も数える。 */
  readonly round: number;
  /** PR 前のレビューの記録の数。 */
  readonly rounds: number;
  /** レビューの報告の中での位置。0 から数える。 */
  readonly index: number;
  readonly handling: PrePrFindingHandling;
};

/**
 * 監査の頼みに載せる、PR 前のレビュー1回の結果。
 *
 * `reviewed` の `countable` は、指摘の件数を言ってよいか(`completedFindingCount`)である。
 * 言えない報告は、指摘が空でも、指摘がないとは言えない。
 */
export type AuditPrePrReview =
  | {
      readonly outcome: "reviewed";
      readonly countable: boolean;
      /** 報告の指摘ごとの扱い。報告と同じ並びである。 */
      readonly handlings: readonly PrePrFindingHandling[];
    }
  | { readonly outcome: "skipped"; readonly reason: PrePrReviewSkipReason }
  | { readonly outcome: "failed"; readonly reason: PrePrReviewFailureReason };

// 指摘の扱いを、その検証済みのコミットの直しの記録から決める。
function handlingOf(
  fix: PrePrReviewFix | undefined,
  index: number,
): PrePrFindingHandling {
  if (fix === undefined) return { kind: "no_fix_record" };
  if (fix.state === "started") return { kind: "fix_unfinished" };
  const decision = fix.findings[index];
  // 読み戻せない記録は、指摘ごとの扱いを空にして返る(`readPrePrReviewFix`)。報告より少ない記録も、この指摘の扱いを持たない。
  if (decision === undefined) return { kind: "fix_unreadable" };
  return decision.status === "unfixed"
    ? { kind: "unfixed", reason: fix.reason }
    : { kind: decision.status, reply: decision.reply };
}

/**
 * PR 前のレビューの記録と直しの記録から、監査の頼みに載せるものを作る。
 *
 * 記録は、記録した時刻の古い順に並べ直す。同じ時刻は、渡された順のままである。
 * 1回目、2回目と数えるのは、並べた後の順である。見送りと失敗の記録も数える。
 * 直しの記録は、実行と、レビューした検証済みのコミットが同じものを選ぶ。
 *
 * @param input `reviews` は、この PR に属する実行の PR 前のレビューの記録。`fixes` は、同じ実行の直しの記録。
 * @returns `reviews` は、1回ごとの結果。`findings` は、レビューした報告の指摘と扱い。
 */
export function auditPrePrReviews(input: {
  readonly reviews: readonly PrePrReview[];
  readonly fixes: readonly PrePrReviewFix[];
}): {
  readonly reviews: readonly AuditPrePrReview[];
  readonly findings: readonly PrePrAuditFinding[];
} {
  const ordered = input.reviews.toSorted(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  );
  const reviews: AuditPrePrReview[] = [];
  const findings: PrePrAuditFinding[] = [];
  ordered.forEach((review, position) => {
    if (review.outcome !== "reviewed") {
      reviews.push(
        review.outcome === "skipped"
          ? { outcome: "skipped", reason: review.reason }
          : { outcome: "failed", reason: review.reason },
      );
      return;
    }
    const fix = input.fixes.find(
      (one) => one.runId === review.runId && one.headSha === review.headSha,
    );
    const own = review.report.findings.map(
      // 監査は本文も先頭の300字(`BODY_MAX`)までしか使わないので、確かめたことは、監査に渡さない。
      ({ checked: _checked, ...one }, index): PrePrAuditFinding => ({
        ...one,
        review: "pre_pr",
        round: position + 1,
        rounds: ordered.length,
        index,
        handling: handlingOf(fix, index),
      }),
    );
    findings.push(...own);
    reviews.push({
      outcome: "reviewed",
      countable: completedFindingCount(review.report) !== null,
      handlings: own.map((one) => one.handling),
    });
  });
  return { reviews, findings };
}

// 見送りと失敗の理由の文。`src/shared/pre-pr-review-text.ts` と同じ理由を、別の形で持つ。
// 層の決まりで、server は shared を import できず、共有できない。理由を足すときは、両方に足す(網羅は、型が確かめる)。
// 読み戻せなかった記録(`unreadable_record`)は、理由でなく事実を書くので、ここにない。
const REASON_TEXTS = {
  empty_diff: "変更がなかったため",
  budget_short: "実行の金額の残りが足りなかったため",
  time_short: "実行の時間の残りが足りなかったため",
  diff_unreadable: "変更の差分を読めなかったため",
  budget_cap: "レビューの金額の上限に達したため",
  time_cap: "レビューの時間の上限に達したため",
  run_limit: "実行の上限に達したため",
  extension_mismatch: "拡張のファイルが書いた後に変わっていたため",
  agent_error: "エージェントの起動が終わらなかったため",
  no_report: "決まった形の報告が得られなかったため",
} as const satisfies Record<
  Exclude<
    PrePrReviewSkipReason | PrePrReviewFailureReason,
    "unreadable_record"
  >,
  string
>;

/** 背景の1行に並べる、PR 前のレビューの回数の上限。超えた分は、回数だけを書く。 */
const LINE_REVIEWS_MAX = 5;

// 扱いごとの件数の句。決めた扱いの件数と、記録の欠けの件数を、0件のものを除いて並べる。
function handlingCountText(handlings: readonly PrePrFindingHandling[]): string {
  const count = (kinds: readonly PrePrFindingHandling["kind"][]) =>
    handlings.filter((one) => kinds.includes(one.kind)).length;
  const decided = fixCountText({
    fixed: count(["fixed"]),
    unfixed: count(["declined", "unfixed"]),
    answered: count(["answered"]),
  });
  const gaps = [
    ["直しの記録がない", count(["no_fix_record"])],
    ["直しの記録が途中のまま", count(["fix_unfinished"])],
    ["直しの記録を読み戻せなかった", count(["fix_unreadable"])],
  ]
    .filter(([, number]) => number !== 0)
    .map(([label, number]) => `${label}${number}件`);
  return [...(decided === undefined ? [] : [decided]), ...gaps].join("、");
}

// 1回の結果の文。
function reviewText(review: AuditPrePrReview): string {
  switch (review.outcome) {
    case "skipped":
      return `行っていない（${REASON_TEXTS[review.reason]}）`;
    case "failed":
      return review.reason === "unreadable_record"
        ? "記録を読み戻せなかった"
        : `終えられなかった（${REASON_TEXTS[review.reason]}）`;
    case "reviewed": {
      const counts = handlingCountText(review.handlings);
      const total = review.handlings.length;
      if (!review.countable) {
        return total === 0
          ? "行った。ただし、報告が最後まで終わっていないか、一部を省いているので、指摘の有無は言えない"
          : `行った。指摘${total}件を読めた（報告が最後まで終わっていないか、一部を省いているので、全部とは限らない。${counts}）`;
      }
      return total === 0
        ? "行った。指摘なし"
        : `行った。指摘${total}件（${counts}）`;
    }
  }
}

/**
 * 背景の「PR 前のレビュー」の行に書く、結果の文。
 *
 * 行っていない(理由を添える)、終えられなかった(理由を添える)、記録を読み戻せなかった、行った(指摘の件数と扱いごとの件数)を、見分けて書く。
 * 記録が1つもなければ、「記録なし」と書く。
 * 複数回あるときは、古い順に「N回目」を付ける。上限(`LINE_REVIEWS_MAX`)を超えた分は、回数だけを書く。
 *
 * @param reviews 古い順の、1回ごとの結果(`auditPrePrReviews`)。
 */
export function prePrReviewLine(reviews: readonly AuditPrePrReview[]): string {
  const [only, ...rest] = reviews;
  if (only === undefined) return "記録なし";
  if (rest.length === 0) return reviewText(only);
  const shown = reviews
    .slice(0, LINE_REVIEWS_MAX)
    .map((review, index) => `${index + 1}回目: ${reviewText(review)}`);
  const left = reviews.length - shown.length;
  return `${reviews.length}回（${[...shown, ...(left === 0 ? [] : [`ほか${left}回`])].join("、")}）`;
}

/**
 * 載せる指摘がないときの節に書く、PR 前のレビューについての1文。
 *
 * 指摘がなかったと言えるのは、記録があり、すべてが、最後まで終えた報告で、指摘が1件もなかったときだけである。
 * ほかは、指摘がないと言わず、背景の行を指す。
 *
 * @param reviews 古い順の、1回ごとの結果(`auditPrePrReviews`)。
 */
export function prePrReviewNote(reviews: readonly AuditPrePrReview[]): string {
  if (reviews.length === 0) return "PR 前のレビューの記録は、ありません。";
  const none = reviews.every(
    (review) =>
      review.outcome === "reviewed" &&
      review.countable &&
      review.handlings.length === 0,
  );
  return none
    ? "PR 前のレビューの指摘は、ありませんでした。"
    : "PR 前のレビューの指摘の中身は、ありません。結果は、背景の「PR 前のレビュー」の行のとおりです。";
}
