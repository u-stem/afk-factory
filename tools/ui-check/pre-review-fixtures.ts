/**
 * PR 前のレビューの見本。偽の claude が返す報告。
 *
 * 見本の項目(`STORE_WORK_ITEMS.prePrReviewed`)は、実装の項目で、PR を作る前に、変更をレビューされる。
 * 報告は、直す点(`must`)が1件、小さな点(`nits`)が1件、確かめていないことが1件ある。
 * 中身は、画面で指摘をどう出すかを撮るための見本で、実際のレビューに近い、信じられる日本語にしてある。
 */

/** 見本の項目の題。偽の claude は、PR 前のレビューの頼みの区切りから、この題を読む。 */
export const PRE_PR_REVIEWED_TITLE =
  "商品の一覧を、価格の順に並べ替えられるようにする";

// 形は src/server/infrastructure/review-report.ts の入力と同じ。方式と先頭のコミットは、ファクトリーが足す。
const PRE_REVIEW_OUTPUT = {
  summary:
    "並べ替えの選択肢を足す変更を読んだ。選んだ順は、アドレスの sort に残り、一覧は、その値で並ぶ。価格が同じ商品の並びと、価格を持たない商品の扱いに、直す点が1つある。",
  findings: [
    {
      path: "src/search/sort-products.ts",
      line: 18,
      label: "must",
      title: "価格のない商品が、先頭に並んでしまう",
      body: "価格が `null` の商品は、数の比べ方で `0` として扱われ、安い順の先頭に並ぶ。\n\n- 価格のない商品は、並びの最後に置く\n- 同じ価格の商品は、名前の順に並べて、並びが毎回同じになるようにする",
    },
    {
      path: null,
      line: null,
      label: "nits",
      title: "並べ替えの選択肢の名前が、一覧の見出しとそろっていない",
      body: "選択肢は「安い順」と「高い順」だが、見出しは「価格」と書かれている。見出しを「価格（安い順）」のように、選んだ順が分かる名前にすると、読み違えない。",
    },
  ],
  unverified: [
    "価格の単位が、商品ごとに違う場合(円とドル)の並びは、確かめていない。",
  ],
} as const;

/**
 * 偽の claude が、PR 前のレビューの報告を頼まれたときの答え。
 *
 * @returns 直す点が1件、小さな点が1件、確かめていないことが1件の報告。
 */
export function preReviewOutput() {
  return PRE_REVIEW_OUTPUT;
}
