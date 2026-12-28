import { isCanceledMidRun, type RunResult } from "@/server/domain/run";
import {
  holdsRepository,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import { effectiveRepository } from "@/server/domain/work-item-repository-choice";

/**
 * リポジトリを外すかの判断。
 *
 * `remove` の `pin` は、外すリポジトリを選ばずに使っていたタスクの ID(完了と中止も含む)。外すときに、外すリポジトリの名前を選んだものとして書く。
 * `in_use` は、外さずに断ること。`confirm` は、外す前に利用者に確かめること。`workItemCount` は、選び直しが要るタスクの数。
 */
export type RemovalDecision =
  | { readonly kind: "remove"; readonly pin: readonly string[] }
  | { readonly kind: "in_use" }
  | { readonly kind: "confirm"; readonly workItemCount: number };

// 外す前に確かめを求める状態。着手待ち、保留、失敗は、外すと、リポジトリを選び直すまで始まらない。
// マージ後の CI 待ちは、外すと CI を待たずに完了になる(見張れなくなるため)。
const CONFIRMED_BEFORE_REMOVAL: ReadonlySet<WorkItemStatus> = new Set([
  "todo",
  "on_hold",
  "failed",
  "merge_checking",
]);

/**
 * リポジトリを外すかを、それを使うタスクの状態で決める。
 *
 * 使うとは、タスクが実際に使うリポジトリ(`effectiveRepository`)が、外すリポジトリであること。
 * 進行中、一時停止、入力待ち、確認待ちのタスクと、進行中、一時停止、入力待ちから中止したタスク(`isCanceledMidRun`)が使っていれば、確かめた後でも断る。
 * 中止したタスクは、元に戻すと一時停止か入力待ちに戻り、続きを同じリポジトリで進めるため。
 * 着手待ちか失敗のタスクと、マージ後の CI 待ちのタスクが使っていれば、確かめていなければ確かめを求める。
 * マージ後の CI 待ちのタスクは、外すと、CI を待たずに完了になる。
 * 外すときは、選ばずに(プロダクトのただ1つのリポジトリとして)使っていたタスクを、状態によらず `pin` に挙げる。
 * 外した後に、ほかのリポジトリへ黙って移らないよう、外すリポジトリの名前を残すため。中止のタスクも、元に戻すかやり直すと動き出すので含める。
 * ほかの完了と中止のタスクは、断るか確かめるかの判断には数えない。
 *
 * @param input 外すリポジトリの正式な名前、プロダクトのリポジトリの名前、プロダクトの生きているタスク(最新の実行の結果と、開いた入力待ちの止まりがあるかを添える。実行がなければ undefined)、利用者が確かめたか。
 * @returns 外すかの判断。
 */
export function judgeRepositoryRemoval(input: {
  readonly fullName: string;
  readonly productRepositories: readonly string[];
  readonly workItems: readonly {
    readonly id: string;
    readonly status: WorkItemStatus;
    readonly repository: string | null;
    readonly latestRunResult: RunResult | undefined;
    /** 開いた入力待ちの止まりがあるか(`isCanceledMidRun`)。 */
    readonly hasOpenInputRequest: boolean;
    /** 最後の中止が、PR が閉じられたためか(`isCanceledMidRun`)。 */
    readonly canceledForClosedPullRequest: boolean;
  }[];
  readonly confirmed: boolean;
}): RemovalDecision {
  const users = input.workItems.filter(
    (item) =>
      effectiveRepository(item.repository, input.productRepositories) ===
      input.fullName,
  );
  // worktree や PR を持っているタスクが使っていれば、外すと続きの行き場がなくなる。
  if (
    users.some(
      (item) =>
        holdsRepository(item.status) ||
        isCanceledMidRun(
          item.status,
          item.latestRunResult,
          item.hasOpenInputRequest,
          item.canceledForClosedPullRequest,
        ),
    )
  ) {
    return { kind: "in_use" };
  }
  const waiting = users.filter((item) =>
    CONFIRMED_BEFORE_REMOVAL.has(item.status),
  );
  if (waiting.length > 0 && !input.confirmed) {
    return { kind: "confirm", workItemCount: waiting.length };
  }
  return {
    kind: "remove",
    pin: users
      .filter((item) => item.repository === null)
      .map((item) => item.id),
  };
}
