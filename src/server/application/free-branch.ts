import type { GitWorkspace } from "@/server/application/ports/git-workspace";

/**
 * 複製に、ローカルにも origin にもない、最初の候補のブランチを選ぶ。
 *
 * 残っている origin のブランチと同じ名前では、push が断られるため。
 * 作業項目の実行と、設定の PR が、同じ決め方で使う。
 * 複製のブランチを読むので、複製に触るほかの git と重ならないよう、git の錠の中で呼ぶ。
 * 作業項目の着手は、確かめの回の全体が錠の中で流れる(`src/server/main.ts` の `watchStart`)。リポジトリの準備は、呼ぶ側が錠を取る。
 *
 * @param git 複製のブランチを調べる git。
 * @param repository 調べる複製の `owner/name`。
 * @param candidate 何番目の候補かから、ブランチの名前を作る関数。1 番目に接尾辞を付けるかは、この関数が決める。
 * @param first 最初に試す番号(1 から)。それより小さい番号は試さない。
 * @returns 空いているブランチの名前。
 */
export async function firstFreeBranch(
  git: Pick<GitWorkspace, "branchTaken">,
  repository: string,
  candidate: (attempt: number) => string,
  first: number,
): Promise<string> {
  for (let attempt = first; ; attempt += 1) {
    const branch = candidate(attempt);
    if (!(await git.branchTaken(repository, branch))) return branch;
  }
}
