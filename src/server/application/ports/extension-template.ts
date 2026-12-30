import type { GitIdentity } from "@/server/domain/git-identity";

/** テンプレートを push した結果。失敗の `detail` は、ログに残すための理由で、画面には出さない。 */
export type TemplatePushAnswer =
  { readonly ok: true } | { readonly ok: false; readonly detail: string };

/**
 * テンプレートを読んだ結果。
 *
 * 読めたときは、読んだ中身を push する関数 `push` を持つ。
 * 読めなかったときの `detail` は、ログに残すための理由で、画面には出さない。
 */
export type TemplatePreparation =
  | {
      readonly ok: true;
      /**
       * テンプレートを、既定のブランチ(`main`)の最初のコミットとして push する。
       *
       * @param fullName push 先の `owner/name`。
       */
      readonly push: (fullName: string) => Promise<TemplatePushAnswer>;
    }
  | { readonly ok: false; readonly detail: string };

/**
 * 拡張リポジトリのテンプレートを、空のリポジトリへ、最初のコミットとして push する。
 *
 * テンプレートの中身は、AFK Factory に同梱したファイルである(`templates/product-extension/`)。
 * 読むのは、決まったファイルだけで、1つでも足りないか、ほかのものがあれば、読めないものとする。
 * コミットの作者とコミッターは、利用者の git の名前とメールアドレスで、末尾に署名が付く。
 * 例外は投げない。ネットワークを使うので、push は数秒かかることがある。
 */
export interface ExtensionTemplate {
  /**
   * 同梱のテンプレートを読む。リポジトリを作る前に呼び、読めなければ何も作らない。要求のたびに読み直す。
   *
   * @param author コミットの作者とコミッターにする、利用者の git の名前とメールアドレス。受ける形でなければ、読めないものとする。
   * @param signature コミットの末尾に付ける署名。作る時点の設定の値を渡す。
   */
  prepare(author: GitIdentity, signature: string): TemplatePreparation;
}
