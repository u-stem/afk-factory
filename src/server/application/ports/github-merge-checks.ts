import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  DefaultBranchCi,
  DefaultBranchHead,
  MergeCheckState,
} from "@/server/domain/post-merge";

/**
 * GitHub の、マージのコミットと、既定のブランチの先頭の、チェックの状態を読む。
 *
 * 認証は外の道具(`gh`)に任せる。読むだけで、GitHub には何も書かない。
 * 例外は投げず、できなければ失敗の種類を返す。ネットワークを使うので、数秒かかることがある。
 */
export interface GithubMergeChecks {
  /**
   * リポジトリの、コミットのチェックの状態を、まとめて読む。
   *
   * 状態は、GitHub がコミットに付けた、状態とチェックの集まり(`statusCheckRollup`)の状態である。
   * 集まりが失敗でも、失敗したチェックがなく、取り消されたチェックだけなら、`cancelled` にする。
   * 取り消されたチェックのほかに、終わっていないチェックがあれば、`pending` にする。
   * チェックを読み切れなかったときと、知らない結果があるときは、`failure` のままにする。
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

  /**
   * リポジトリの既定のブランチの先頭を読む。取り消されたか、失敗したマージのコミットを、先頭で決めるために呼ぶ。
   *
   * 先頭のチェックの状態は、マージのコミットと同じ決め方である(`readMergeCheckStates`)。
   * 含むかは、先頭を取り込み先にして、コミットとの差が0かで決める。
   * リポジトリが読めないとき、既定のブランチがないとき、先頭がコミットでないときは、null で答える。
   *
   * @param fullName リポジトリの正式な表記(`owner/name`)。
   * @param sha 含むかを確かめるコミットの SHA。
   * @returns 既定のブランチの先頭。読めなければ null。
   */
  readDefaultBranchHead(
    fullName: string,
    sha: string,
  ): Promise<GithubAnswer<DefaultBranchHead | null>>;

  /**
   * リポジトリの既定のブランチの、先頭のコミットと、その CI の落ちた手順を読む。
   *
   * 読むのは、GitHub Actions の、失敗したジョブの中の、失敗した手順である。
   * 取り消された実行の中の失敗は、数えない。まだ動いているジョブがあっても、もう失敗したジョブの分は答える。
   * 100件を超えたチェックと手順は、読まない。
   * リポジトリが読めないとき、既定のブランチがないとき、先頭がコミットでないときは、null で答える。
   *
   * @param fullName リポジトリの正式な表記(`owner/name`)。
   * @returns 先頭のコミットと、落ちた手順の名前。読めなければ null。
   */
  readDefaultBranchCi(
    fullName: string,
  ): Promise<GithubAnswer<DefaultBranchCi | null>>;
}
