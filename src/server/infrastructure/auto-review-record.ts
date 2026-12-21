import { z } from "zod";

import {
  type AutoReviewReason,
  isAutoReviewReason,
} from "@/server/domain/auto-review";

// 理由は、文字列の並びとして読む。今の鍵かどうかは、読んだ後に1つずつ見る。
const reasonsSchema = z.array(z.string());

/**
 * 保存した、PR 後のレビューを自動で頼んだ理由を、読み戻す。
 *
 * 投げない。ほかの実行と一覧を、読めなくしないため。
 * 読み戻せない値(JSON でない、文字列の並びでない)と、今の鍵が1つも残らない値は、記録なしとして null を返す。
 * 今の鍵にない理由(消したか、名前を変えた鍵)は、その鍵だけを落とす。ログには書かない。
 *
 * @param stored `runs.auto_review_reasons` の値。
 * @returns 理由の並び。記録がないか、読み戻せなければ null。
 */
export function parseStoredAutoReview(
  stored: string | null,
): readonly AutoReviewReason[] | null {
  if (stored === null) return null;
  try {
    const parsed = reasonsSchema.safeParse(JSON.parse(stored));
    if (!parsed.success) return null;
    const reasons = parsed.data.filter(isAutoReviewReason);
    return reasons.length === 0 ? null : reasons;
  } catch {
    return null;
  }
}

/**
 * 自動で頼んだ理由を、保存する文字列にする。
 *
 * @param reasons 保存する理由。
 */
export function stringifyAutoReview(
  reasons: readonly AutoReviewReason[],
): string {
  return JSON.stringify(reasons);
}
