/** ひな形を push した結果。失敗の `detail` は、ログに残すための理由で、画面には出さない。 */
export type TemplatePushAnswer =
  { readonly ok: true } | { readonly ok: false; readonly detail: string };

/**
 * 拡張リポジトリのひな形を、空のリポジトリへ、最初のコミットとして push する。
 *
 * ひな形の中身は、afk-factory に同梱したファイルである(`templates/product-extension/`)。
 * 例外は投げない。ネットワークを使うので、数秒かかることがある。
 */
export interface ExtensionTemplate {
  /**
   * ひな形を、既定のブランチ(`main`)の最初のコミットとして push する。
   *
   * @param fullName push 先の `owner/name`。
   */
  push(fullName: string): Promise<TemplatePushAnswer>;
}
