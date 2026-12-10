/**
 * Issue のラベルの接頭辞の欄のエラー。ファクトリー全体の設定の API と、プロダクトの API が返すもののうち、この欄に届くコード。
 */
export type IssueLabelPrefixError =
  | { readonly code: "required" }
  | { readonly code: "invalid_value" }
  | { readonly code: "too_long"; readonly max: number }
  | { readonly code: "invalid_type" };

/**
 * 接頭辞の欄のエラーのコードから、画面に出す文を作る。
 *
 * 文は欄の下に出すので、欄の名前は含めない。決まりは、サーバーが返したコードと値から組み立てる。
 * 使える文字は、エラーのときにだけ伝える(docs/ui/principles.md の「フォーム」)。
 *
 * @param error 接頭辞の欄のエラーの1件。
 * @returns 日本語の文。
 */
export function describeIssueLabelPrefixError(
  error: IssueLabelPrefixError,
): string {
  switch (error.code) {
    case "required":
      return "入力してください。";
    case "invalid_value":
      return "小文字の英数字とハイフンで、先頭は英数字にしてください。";
    case "too_long":
      return `${error.max}文字以内で入力してください。`;
    case "invalid_type":
      return "入力の形式が正しくありません。";
  }
}
