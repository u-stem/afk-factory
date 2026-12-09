import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  CiSettings,
  UNREADABLE,
  WorkflowRead,
} from "@/server/domain/ci-exposure";

/**
 * リポジトリの CI の設定を、GitHub で読む。
 *
 * 読むだけで、GitHub の設定は変えない。認証は外の道具(`gh`)に任せ、ファクトリーは秘密の情報を持たない。
 * 権限が足りずに読めない設定は、失敗にせず、読めなかったものとして値に載せる。
 * 問い合わせられなければ、例外は投げず、失敗の種類を返す。ネットワークを使うので、数秒かかることがある。
 */
export interface CiExposureSource {
  /** `owner/name` のリポジトリの CI の設定を読む。Actions が無効なら、ほかは読まない。 */
  read(fullName: string): Promise<GithubAnswer<CiSettings>>;

  /**
   * `owner/name` のリポジトリの、ワークフローだけを読む。
   *
   * `read` の `workflows` と同じ読み方(`readWorkflows`)である。ほかの設定を読まないので、軽い。
   * フォルダごと読めなければ `UNREADABLE` を値に載せる。
   *
   * @param fullName リポジトリの正式な表記。
   * @param commit 読むコミット(16進数の40桁か64桁)。省くと、既定のブランチ。形が違うか、そのコミットがなければ、`UNREADABLE`。
   */
  readWorkflows(
    fullName: string,
    commit?: string,
  ): Promise<GithubAnswer<readonly WorkflowRead[] | typeof UNREADABLE>>;
}
