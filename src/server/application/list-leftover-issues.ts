import type { IssueLeftoverTarget } from "@/server/application/ports/issue-leftover-store";
import {
  type IssueLeftover,
  type IssueLeftoverDeps,
  type LeftoverClosableDeps,
  readIssueLeftover,
} from "@/server/application/read-issue-leftover";

/** 元の Issue が残っているタスクの1行。 */
export type LeftoverIssueItem = Pick<
  IssueLeftoverTarget,
  "workItemId" | "workItemNumber" | "title" | "mergedAt" | "issue"
> & {
  /** 効いているプロダクトの ID。未定なら null。 */
  readonly productId: string | null;
  readonly leftover: IssueLeftover;
};

export type ListLeftoverIssues = () => readonly LeftoverIssueItem[];

/**
 * マージで完了した後に、元の Issue が残っているタスクを並べるユースケースを作る。
 *
 * 保存した記録だけを読む。GitHub には問い合わせない。
 * 人の出番(`listAttention`)には数えない。
 *
 * @param deps 知らせを読む保存先と、閉じてよいかを決めるのに読む保存先。
 * @returns マージの新しい順の一覧を返す関数。
 */
export function createListLeftoverIssues(
  deps: {
    readonly leftovers: Pick<IssueLeftoverDeps["leftovers"], "listTargets">;
    readonly runs: IssueLeftoverDeps["runs"];
  } & LeftoverClosableDeps,
): ListLeftoverIssues {
  return () =>
    deps.leftovers.listTargets().flatMap((target) => {
      const leftover = readIssueLeftover(target, deps);
      return leftover === null
        ? []
        : [
            {
              workItemId: target.workItemId,
              workItemNumber: target.workItemNumber,
              title: target.title,
              productId:
                deps.workItems.findById(target.workItemId)
                  ?.effectiveProductId ?? null,
              mergedAt: target.mergedAt,
              issue: target.issue,
              leftover,
            },
          ];
    });
}
