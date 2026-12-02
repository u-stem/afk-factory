/** 種別の保存に失敗した理由。`updateWorkItem` の失敗の理由と同じ。 */
type KindSaveFailure = "invalid" | "not_found" | "network" | "server";

/**
 * 種別の保存に失敗したことを伝える文を作る。トーストに出す。
 *
 * 画面を移った後に届くことがあるので、どの項目のことかをタイトルで示す。
 * 選択肢は決まった値だけなので、`invalid` はサーバーとの食い違いとして、サーバーのエラーと同じ文にする。
 *
 * @param reason 失敗の理由。
 * @param title 項目のタイトル。
 */
export function kindSaveFailureMessage(
  reason: KindSaveFailure,
  title: string,
): string {
  switch (reason) {
    case "network":
      return `「${title}」の種別を保存できませんでした。サーバーに接続できませんでした。`;
    case "server":
    case "invalid":
      return `「${title}」の種別を保存できませんでした。サーバーでエラーが起きました。`;
    case "not_found":
      return `「${title}」は見つかりません。`;
  }
}
