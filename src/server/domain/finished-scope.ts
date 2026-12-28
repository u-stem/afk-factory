/**
 * 終わった仕事の一覧に並べる範囲。
 *
 * - `work`: レビューと監査のほか。人が頼んだ仕事と、ファクトリーが足した改善が入る
 * - `all`: レビューと監査も含めた、すべて
 */
export const FINISHED_SCOPES = ["work", "all"] as const;

export type FinishedScope = (typeof FINISHED_SCOPES)[number];
