/**
 * 終わった項目の一覧を絞る組。どの項目も、1つの組だけに入る。
 *
 * - `work`: レビューと監査のほか。人が頼んだ仕事と、ファクトリーが足した改善が入る
 * - `reviews`: レビュー(種別が `review`)
 * - `audits`: 監査(追加元が `audit`)
 */
export const FINISHED_GROUPS = ["work", "reviews", "audits"] as const;

export type FinishedGroup = (typeof FINISHED_GROUPS)[number];
