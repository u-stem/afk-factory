import {
  type ClosingDeps,
  closingTarget,
} from "@/server/application/commit-closing-references";
import type {
  IssueLeftoverStore,
  IssueLeftoverTarget,
} from "@/server/application/ports/issue-leftover-store";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { factoryClosedIssue } from "@/server/domain/closing-reference";
import {
  type IssueLeftoverState,
  issueLeftoverStateOf,
} from "@/server/domain/issue-leftover";
import {
  type OmissionsReading,
  readOmissions,
} from "@/server/domain/pr-omissions";

/** マージの後に残っている、元の Issue の知らせ。 */
export type IssueLeftover = {
  readonly state: IssueLeftoverState;
  /** ファクトリーが閉じてよい Issue か。PR と同じリポジトリの Issue で、閉じる予定が進行中でないときだけ真。 */
  readonly closable: boolean;
  /** PR に入れなかった部分。文は、エージェントが書いた信頼しない文である。 */
  readonly omissions: OmissionsReading;
  /** マージした PR の URL。記録がなければ null。入れなかった部分を読めないときに、本文を読む行き先である。 */
  readonly pullRequestUrl: string | null;
};

/** 知らせを読む保存先。 */
export type IssueLeftoverDeps = {
  readonly leftovers: Pick<IssueLeftoverStore, "listTargets" | "findTarget">;
  readonly runs: Pick<RunRepository, "prBodies">;
};

/** 元の Issue を、ファクトリーが閉じてよいかを決めるのに読む保存先。 */
export type LeftoverClosableDeps = Pick<
  ClosingDeps,
  "issues" | "splits" | "products"
> & { readonly workItems: Pick<WorkItemRepository, "findById"> };

/**
 * 元の Issue が、ファクトリーの閉じてよいリポジトリにあるか。知らせの表示と、閉じると選ぶ操作が、同じ答えを使うための関数である。
 *
 * PR の本文に閉じる行を足すかと同じ決まりで見分ける(`closingTarget` と `factoryClosedIssue`)。
 * PR を作った実行が持つリポジトリの ID を先に使い、なければ、登録した行の ID で補う。登録した行は、マージの後に、外されたり、付け替えられたりするため。
 *
 * @param target 元の Issue を確かめる対象。
 * @param deps タスク、元の Issue、分けたサブタスクの親、リポジトリの行を読む保存先。
 */
export function isLeftoverClosable(
  { workItemId, pullRequest }: IssueLeftoverTarget,
  deps: LeftoverClosableDeps,
): boolean {
  const closing = closingTarget(
    deps,
    { workItemId, repository: pullRequest.repository },
    deps.workItems.findById(workItemId)?.effectiveProductId ?? null,
  );
  if (closing === undefined || !closing.closes) return false;
  return (
    factoryClosedIssue(closing.issue, {
      ...closing.pullRequest,
      githubId: pullRequest.repositoryId ?? closing.pullRequest.githubId,
    }) !== undefined
  );
}

/**
 * 対象のタスクの知らせを読む。一覧と詳細が、同じ決まりで出すための関数である。
 *
 * @param target 元の Issue を確かめる対象。
 * @param deps PR の本文の控えを引く保存先と、閉じてよいかを決めるのに読む保存先。
 * @returns 知らせ。知らせるものがなければ null。
 */
export function readIssueLeftover(
  target: IssueLeftoverTarget,
  deps: Pick<IssueLeftoverDeps, "runs"> & LeftoverClosableDeps,
): IssueLeftover | null {
  const state = issueLeftoverStateOf(target.record, target.closure);
  if (state === null) return null;
  return {
    state,
    closable: state !== "closing" && isLeftoverClosable(target, deps),
    omissions: readOmissions(deps.runs.prBodies(target.runId)[0]),
    pullRequestUrl: target.pullRequest.url,
  };
}
