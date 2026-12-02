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
