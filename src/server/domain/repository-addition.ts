import type { WorkItemStatus } from "@/server/domain/work-item";

/** リポジトリを登録するときに、選んだものとして書く名前と、書くタスクの ID。 */
export type AdditionPin = {
  readonly fullName: string;
  readonly pin: readonly string[];
};

/**
 * リポジトリを登録するときに、前のリポジトリの名前を書くタスクを決める。
 *
 * プロダクトのリポジトリが1つから2つになると、選ばずに使っていたタスクは、使うリポジトリが決まらなくなる(`effectiveRepository`)。
 * そこで、選ばずに使っていたタスクに、状態によらず、前のリポジトリの名前を選んだものとして書く。外すときの書き込み(`judgeRepositoryRemoval`)と同じ形にする。
 * 進行中、一時停止、確認待ちのタスクは、前のリポジトリで worktree か PR を持つ。書かないと、外すときの断りと再開の前の確かめが、そのタスクを見落とす。
 * 中止のタスクも、元に戻すと一時停止に戻りうるので含める。着手待ちと失敗のタスクも、黙って選び直しの要るタスクにしないため含める。
 *
 * @param input 登録する前のプロダクトのリポジトリの名前と、プロダクトの生きているタスク。
 * @returns 書く名前とタスクの ID。登録する前のリポジトリがちょうど1つでなければ undefined。
 */
export function judgeRepositoryAddition(input: {
  readonly productRepositories: readonly string[];
  readonly workItems: readonly {
    readonly id: string;
    readonly status: WorkItemStatus;
    readonly repository: string | null;
  }[];
}): AdditionPin | undefined {
  // `noUncheckedIndexedAccess` で要素が undefined になりうるので、長さと合わせて確かめる。
  const [only] = input.productRepositories;
  if (input.productRepositories.length !== 1 || only === undefined) {
    return undefined;
  }
  return {
    fullName: only,
    pin: input.workItems
      .filter((item) => item.repository === null)
      .map((item) => item.id),
  };
}
