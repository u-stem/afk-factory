import type { WorkItemStatus } from "@/server/domain/work-item";

/** リポジトリを登録するときに、選んだものとして書く名前と、書く作業項目の ID。 */
export type AdditionPin = {
  readonly fullName: string;
  readonly pin: readonly string[];
};

/**
 * リポジトリを登録するときに、前のリポジトリの名前を書く作業項目を決める。
 *
 * プロダクトのリポジトリが1つから2つになると、選ばずに使っていた項目は、使うリポジトリが決まらなくなる(`effectiveRepository`)。
 * そこで、選ばずに使っていた項目に、状態によらず、前のリポジトリの名前を選んだものとして書く。外すときの書き込み(`judgeRepositoryRemoval`)と同じ形にする。
 * 進行中、一時停止、確認待ちの項目は、前のリポジトリで worktree か PR を持つ。書かないと、外すときの断りと再開の前の確かめが、その項目を見落とす。
 * 中止の項目も、元に戻すと一時停止に戻りうるので含める。着手待ちと失敗の項目も、黙って選び直しの要る項目にしないため含める。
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
      .filter((item) => item.repository === null)
      .map((item) => item.id),
  };
}
