import type { WorkItemStatus } from "@/shared/api-types";

/** マージの前にすることの文。`afktory show` が、点の数の下に出す。 */
export const OPEN_POINTS_ADVICE =
  "PR で読み、答えを決めてからマージしてください。";

/**
 * PR の本文に、人が決める点が並んでいることの文を作る。画面と `afktory show` が、同じ文を出す。
 *
 * 点の中身は出さない。本文と同じことを、2か所に出さないためである。
 * 「マージの前に決める」と言うのは、レビューの投稿が数える点(質問と、確かめていないこと)と、別の数だからである。
 *
 * @param item タスクの状態と、本文から数えた点の数(詳細の応答の `openPointCount`)。欄を持たない古いサーバーでは undefined で、ないものとする。
 * @returns 文。PR の確認待ちでないか、点がなければ undefined。
 */
export function openPointsText(item: {
  readonly status: WorkItemStatus;
  readonly openPointCount?: number | undefined;
}): string | undefined {
  const count = item.openPointCount ?? 0;
  if (item.status !== "in_review" || count === 0) return undefined;
  // 「つ」で数えられるのは、9 までである。
  return `マージの前に決めることが${count < 10 ? `${count}つ` : `${count}件`}あります`;
}
