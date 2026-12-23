import type {
  IssueLeftoverStore,
  IssueLeftoverTarget,
} from "@/server/application/ports/issue-leftover-store";
import type { RunRepository } from "@/server/application/ports/run-repository";
import {
  type IssueLeftoverState,
  issueLeftoverStateOf,
} from "@/server/domain/issue-leftover";
import {
  type OmissionsReading,
  readOmissions,
} from "@/server/domain/pr-omissions";
import { isSameRepository } from "@/server/domain/repository-identity";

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

/**
 * 対象の項目の知らせを読む。一覧と詳細が、同じ決まりで出すための関数である。
 *
 * @param target 元の Issue を確かめる対象。
 * @param runs PR の本文の控えを引く保存先。
 * @returns 知らせ。知らせるものがなければ null。
 */
export function readIssueLeftover(
  target: IssueLeftoverTarget,
  runs: IssueLeftoverDeps["runs"],
): IssueLeftover | null {
  const state = issueLeftoverStateOf(target.record, target.closure);
  if (state === null) return null;
  const { issue, pullRequest } = target;
  return {
    state,
    closable:
      state !== "closing" &&
      isSameRepository(
        { githubId: issue.repositoryId, fullName: issue.repository },
        {
          githubId: pullRequest.repositoryId,
          fullName: pullRequest.repository,
        },
      ),
    omissions: readOmissions(runs.prBodies(target.runId)[0]),
    pullRequestUrl: pullRequest.url,
  };
}
