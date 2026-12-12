import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { MergeCheckState } from "@/server/domain/post-merge";

/**
 * GitHub の、マージのコミットのチェックの状態を読む。
 *
 * 認証は外の道具(`gh`)に任せる。読むだけで、GitHub には何も書かない。
 * 例外は投げず、できなければ失敗の種類を返す。ネットワークを使うので、数秒かかることがある。
 */
export interface GithubMergeChecks {
  /**
   * リポジトリの、コミットのチェックの状態を、まとめて読む。
   *
   * 状態は、GitHub がコミットに付けた、状態とチェックの集まり(`statusCheckRollup`)の状態である。
   * 引けなかったコミット(リポジトリが読めない、コミットがない、コミットでない)と、知らない状態は、答えに入れない。
   * 入れないコミットは、状態が分からないものとして、呼ぶ側が何も変えない。
   * 多くのコミットは、一定の数ずつ分けて問い合わせる。1つでも問い合わせられなければ、全体を失敗にする。
   *
   * @param fullName リポジトリの正式な表記(`owner/name`)。
   * @param shas コミットの SHA。
   * @returns SHA から状態への写し。
   */
  readMergeCheckStates(
    fullName: string,
    shas: readonly string[],
  ): Promise<GithubAnswer<ReadonlyMap<string, MergeCheckState>>>;
}
