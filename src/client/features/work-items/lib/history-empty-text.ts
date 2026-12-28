import {
  isSameFilter,
  WORK_ONLY,
  type WorkFilter,
} from "@/client/features/work-items/lib/work-filter";
import { NO_MATCH_TEXT } from "@/client/features/work-items/lib/work-filter-text";
import { doneEmptyText } from "@/shared/empty-text";

// 終わったものが、レビューと監査だけのときの文。プロダクトのページでは、先頭に「このプロダクトの」を足す。
const NO_WORK_TEXT = "終了したタスクは、レビューと監査のほかにありません。";

/**
 * 履歴が空のときの文を決める。
 *
 * 絞っていて、終わったタスクがほかにあれば、絞ったものがないことを言う。「終了したタスクはまだありません。」は、嘘になるため。
 *
 * @param state.inProduct プロダクトのページか。
 * @param state.finishedCount 同じ範囲(全体か、そのプロダクト)の、終わったタスクの数。レビューと監査も数える。
 * @param state.filter 出している一覧を絞った条件。
 * @returns 空の表示の文。
 */
export function historyEmptyText({
  inProduct,
  finishedCount,
  filter,
}: {
  inProduct: boolean;
  finishedCount: number;
  filter: WorkFilter;
}): string {
  if (filter.length === 0 || finishedCount === 0)
    return doneEmptyText(inProduct);
  if (!isSameFilter(filter, WORK_ONLY)) return NO_MATCH_TEXT;
  return `${inProduct ? "このプロダクトの" : ""}${NO_WORK_TEXT}`;
}
