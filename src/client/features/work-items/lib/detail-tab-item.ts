import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import type { TabItem } from "@/client/lib/list-tabs";
import { postMergeProblemOfState } from "@/shared/post-merge-text";

/**
 * 詳細の項目から、一覧で並ぶタブを決める材料を作る。
 *
 * 詳細は、マージの後の問題を持たず、CI の様子(`postMerge`)だけを持つので、様子から問題を決め直す。
 *
 * @param item 詳細の項目。
 * @returns `tabOfItem` と `listPathOfItem` に渡す材料。
 */
export function detailTabItemOf(
  item: Pick<
    WorkItemDetail,
    | "status"
    | "postMerge"
    | "findingFixWait"
    | "reviewResultWait"
    | "childrenProgress"
  >,
): TabItem {
  return {
    status: item.status,
    postMergeProblem: postMergeProblemOfState(item.status, item.postMerge),
    findingFixWait: item.findingFixWait,
    reviewResultWait: item.reviewResultWait,
    childrenProgress: item.childrenProgress,
  };
}
