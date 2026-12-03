import type { RepositoryLookupResult } from "@/server/domain/repository";

/**
 * GitHub のリポジトリを問い合わせる。
 *
 * 認証は外の道具(`gh`)に任せ、ファクトリーは秘密の情報を持たない。
 */
export interface GithubRepositoryLookup {
  /**
   * `owner/name` のリポジトリの、正式な表記とフォークの元を返す。
   *
   * 並びのすべてを同時に問い合わせ、待つ時間の上限は全体で1つにする。
   * 読めなければ、失敗の種類を返す。例外は投げない。
   * ネットワークを使うので、数秒かかることがある。
   *
   * @param references 入力から作った `owner/name` の並び。大文字と小文字は、正式な表記と違うことがある。
   * @returns `references` と同じ順の答え。
   */
  lookup(
    references: readonly string[],
  ): Promise<readonly RepositoryLookupResult[]>;
}
