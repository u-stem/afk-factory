import {
  holdsRepository,
  type WorkItemStatus,
} from "@/server/domain/work-item";

/** リポジトリを登録するときに、選んだものとして書く名前と、書く作業項目の ID。 */
export type AdditionPin = {
  readonly fullName: string;
  readonly pin: readonly string[];
};

/**
 * リポジトリを登録するときに、前のリポジトリの名前を書く作業項目を決める。
 *
 * プロダクトのリポジトリが1つから2つになると、選ばずに使っていた項目は、使うリポジトリが決まらなくなる(`effectiveRepository`)。
 * 進行中、一時停止、確認待ちの項目は、前のリポジトリで worktree か PR を持っているので、その名前を選んだものとして残す。
 * 残さないと、前のリポジトリを外すときの断り(`judgeRepositoryRemoval`)と、再開の前の確かめが、その項目を見落とす。
 * 待機中、失敗、完了、中止の項目には書かない。待機中と失敗の項目は、選び直すまで着手しない。
 *
 * @param input 登録する前のプロダクトのリポジトリの名前と、プロダクトの生きている作業項目。
 * @returns 書く名前と項目の ID。登録する前のリポジトリがちょうど1つでなければ undefined。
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
      .filter(
        (item) => item.repository === null && holdsRepository(item.status),
      )
      .map((item) => item.id),
  };
}
