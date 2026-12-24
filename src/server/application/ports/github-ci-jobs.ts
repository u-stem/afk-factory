import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { HeadChecks } from "@/server/domain/commit-checks";

/**
 * CI が落ちた PR の、チェックとジョブを読む。
 *
 * GitHub には何も書かない。例外は投げず、問い合わせられなければ、失敗の種類を返す。
 */
export interface GithubCiJobs {
  /**
   * PR の先頭のコミットのチェックを、PR の番号で読む。
   *
   * 取り消された実行の中の失敗は、取り消しにする。PR の取り込みが、失敗を見つける決まりと同じである。
   * ほかは、`GithubReviewPullRequests.readHeadChecks` と同じである。
   *
   * @param repository PR があるリポジトリの正式な表記(`owner/name`)。
   * @param number PR の番号。
   * @returns 読めたチェック。引けなかった(消えた、権限がない)ときは null。
   */
  readHeadChecks(
    repository: string,
    number: number,
  ): Promise<GithubAnswer<HeadChecks | null>>;
}
