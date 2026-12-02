import type { RepositoryLookupResult } from "@/server/domain/repository";

/**
 * GitHub のリポジトリを問い合わせる。
 *
 * 認証は外の道具(`gh`)に任せ、ファクトリーは秘密の情報を持たない。
 */
export interface GithubRepositoryLookup {
  /**
   * `owner/name` のリポジトリの、正式な表記を返す。
   *
   * 読めなければ、失敗の種類を返す。例外は投げない。
   * ネットワークを使うので、数秒かかることがある。
   *
   * @param reference 入力から取り出した `owner/name`。大文字と小文字は、正式な表記と違うことがある。
   */
  lookup(reference: string): Promise<RepositoryLookupResult>;
}
