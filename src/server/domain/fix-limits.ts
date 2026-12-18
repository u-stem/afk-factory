import { PRE_PR_REVIEW_LIMITS } from "@/server/domain/pre-pr-review";

// 役に立つ最小の直し1回の額(米ドル)。
// 型の誤りを約335件から55件へ減らした直しが、8分かかった。残りの約0.6 USD では、何も直せなかった。
// その直しの費用は、記録から読み取れていないので、実測ではなく、見込みの額である。
const SMALLEST_FIX_USD = 1;

/**
 * 直しの上限に数えない回数と、直しを始められる条件。設定にはしない。
 *
 * `formatRounds` は、整形の失敗だけを直させる回数のうち、直しの上限(`MAX_FIXES`)に数えない回数で、1つの流れで数える。
 * 整形の検証は、型検査より前に置かれることが多く、1つのファイルの整形の失敗が、後ろの型の誤りを隠す。
 * 整形だけの直しは、短く安いので、上限を使わせない。
 * 超えた分は、ほかの直しと同じに数える。直しが整形の失敗を繰り返しても、実行の金額と時間の上限が止める。
 * 一時停止から再開した流れは、数え直す。
 *
 * `minBudgetUsd` と `minFormatBudgetUsd` は、直しを始めるのに要る、実行の金額の残りの下限である。
 * どちらも、直しの後に、PR の題と本文を書かせる分(`PRE_PR_REVIEW_LIMITS.reserveUsd`)を取っておく。
 * `minBudgetUsd` は、それに役に立つ最小の直し1回の額を足したもので、数える直しに使う。
 * `minFormatBudgetUsd` は、取り置きだけで、数えない整形だけの直しに使う。整形だけの直しは、短く安いので、直し1回の額を見込まない。
 * 残りが下限を下回れば、直しを始めず、見つけた問題を残して失敗にする。
 * 直しの時間には、同じ下限を置かない。時間の失敗は、記録に見つかっていないため。
 */
export const FIX_LIMITS = {
  formatRounds: 2,
  minBudgetUsd: SMALLEST_FIX_USD + PRE_PR_REVIEW_LIMITS.reserveUsd,
  minFormatBudgetUsd: PRE_PR_REVIEW_LIMITS.reserveUsd,
} as const;
