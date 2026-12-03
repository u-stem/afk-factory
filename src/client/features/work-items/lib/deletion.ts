/**
 * 消したことを知らせる文。追加の知らせと同じく、タイトルをかぎ括弧で囲む。
 *
 * @param title 消した項目のタイトル。
 * @returns トーストの文。
 */
export function deletedMessage(title: string): string {
  return `「${title}」を削除しました`;
}

/** 消すのに失敗したときの文。項目がない(404)ときは、文を出さずに読み直す。 */
export const DELETE_FAILED_MESSAGE =
  "削除できませんでした。もう一度お試しください。";

/**
 * 元に戻すのに失敗したときの文。
 *
 * @param reason 失敗の理由。`not_found` は、項目を完全に消してあること。
 * @returns エラーのトーストの文。
 */
export function restoreFailureMessage(
  reason: "not_found" | "network" | "server",
): string {
  return reason === "not_found"
    ? "この項目は見つかりません。"
    : "元に戻せませんでした。もう一度お試しください。";
}

/** 「元に戻す」で戻し終えたときに開いている画面。全体の一覧(`/`)、プロダクトのページの作業項目のタブ、それ以外。 */
export type RestoreScreen =
  | { readonly kind: "all" }
  | { readonly kind: "product"; readonly productId: string }
  | { readonly kind: "other" };

/**
 * 「元に戻す」で項目を戻した後に、フォーカスを移す先を決める。
 *
 * @param screen 戻し終えたときに開いている画面。
 * @param productId 戻した項目の効いているプロダクトの ID。null なら未定。
 * @returns 戻した行が並ぶ一覧なら `row`。
 *   ほかのプロダクトのページでは、戻した行が見えないので `heading`。
 *   一覧のない画面では `keep`(動かさない)。
 */
export function restoredFocus(
  screen: RestoreScreen,
  productId: string | null,
): "row" | "heading" | "keep" {
  switch (screen.kind) {
    case "all":
      return "row";
    case "product":
      return screen.productId === productId ? "row" : "heading";
    case "other":
      return "keep";
  }
}
