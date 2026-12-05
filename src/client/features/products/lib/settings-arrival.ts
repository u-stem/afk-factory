import { isOnScreen } from "@/client/lib/arrival-focus";

/**
 * プロダクトの設定の画面に着いたときに、フォーカスを受ける欄。
 *
 * `name` は名前の欄(⌘K の「名前を変更」で移ってきたとき)、`repository` はリポジトリの登録の欄(作ったばかりのとき)。
 */
export type SettingsArrival = "name" | "repository";

/**
 * 次にプロダクトの設定の画面に着いたときに、フォーカスを受ける欄の印を作る。印は1つだけ持つ。
 *
 * @returns 印を扱う関数。どれも `this` を使わないので、取り出して渡してよい。
 *   `mark` は印を付ける。前の印は捨てる。
 *   `fieldFor` は、そのプロダクトに付いた印の欄を返す。印がないか、別のプロダクトの印なら undefined。
 *   `forget` は、そのプロダクトの印を忘れる。別のプロダクトの印は残す。続けて作った後のプロダクトの印を、前の保存が消さないため。
 *   `forgetUnlessOn` は、今のパスがそのプロダクトの設定の画面でなければ、その印を忘れる。
 *   移れなかったとき(失敗したか、待つ間に別の画面へ移されたとき)に、印を残さないため。
 */
export function createSettingsArrival() {
  let pending:
    { readonly productId: string; readonly field: SettingsArrival } | undefined;

  const forget = (productId: string) => {
    if (pending?.productId === productId) pending = undefined;
  };

  return {
    mark: (productId: string, field: SettingsArrival) => {
      pending = { productId, field };
    },
    fieldFor: (productId: string): SettingsArrival | undefined =>
      pending?.productId === productId ? pending.field : undefined,
    forget,
    forgetUnlessOn: (productId: string, pathname: string) => {
      if (!isOnScreen(pathname, `/products/${productId}/settings`)) {
        forget(productId);
      }
    },
  };
}
