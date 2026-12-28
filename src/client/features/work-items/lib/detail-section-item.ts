import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import type { WorkItemStatus } from "@/shared/api-types";
import type { ChildrenProgressText } from "@/shared/children-progress-text";
import type { FactoryWait, FindingFixWait } from "@/shared/finding-fix-text";
import {
  postMergeProblemOfState,
  type PostMergeProblemText,
} from "@/shared/post-merge-text";

/**
 * 次に動くのが誰かを決める材料(`sectionOf`)。
 *
 * どの欄も省けない。渡し忘れると、一覧と違う答えになるので、型の検査で落とすため。
 */
export type SectionItem = {
  readonly status: WorkItemStatus;
  /** マージのコミットの CI を待つタスクの、人に知らせる問題(CI の失敗か、終わらないこと)。ないときと、待つタスクでないときは null。 */
  readonly postMergeProblem: PostMergeProblemText | null;
  /** 確認待ちのレビューのタスクが、指摘の修正かその後の再レビューを待っているときの、待っているもの。 */
  readonly findingFixWait: FindingFixWait | null;
  /** PR の確認待ちのタスクが、ファクトリーが進めるのを待っているときの、待っているものとレビューの番号。人の出番なら null。 */
  readonly factoryWait: FactoryWait | null;
  /** サブタスクの完了待ちの親の、サブタスクの進み具合。サブタスクに分けていないタスクでは null。 */
  readonly childrenProgress: ChildrenProgressText | null;
};

/**
 * 詳細のタスクから、次に動くのが誰かを決める材料を作る。
 *
 * 詳細は、マージの後の問題を持たず、CI の様子(`postMerge`)だけを持つので、様子から問題を決め直す。
 *
 * @param item 詳細のタスク。
 * @returns `sectionOf` に渡す材料。
 */
export function detailSectionItemOf(
  item: Pick<
    WorkItemDetail,
    | "status"
    | "postMerge"
    | "findingFixWait"
    | "factoryWait"
    | "childrenProgress"
  >,
): SectionItem {
  return {
    status: item.status,
    postMergeProblem: postMergeProblemOfState(item.status, item.postMerge),
    findingFixWait: item.findingFixWait,
    factoryWait: item.factoryWait,
    childrenProgress: item.childrenProgress,
  };
}
