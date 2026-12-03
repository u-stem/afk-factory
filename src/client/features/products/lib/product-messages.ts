import { PRODUCT_NOT_FOUND_MESSAGE } from "@/client/features/products/lib/product-errors";

// 元に戻すのに、通信かサーバーの都合で失敗したときの文。
const RESTORE_FAILED_MESSAGE = "元に戻せませんでした。もう一度お試しください。";

/**
 * プロダクトを消したことを知らせる文。作業項目と同じく、名前をかぎ括弧で囲む。
 *
 * @param name 消したプロダクトの名前。
 * @returns トーストの文。
 */
export function productDeletedMessage(name: string): string {
  return `「${name}」を削除しました`;
}

/** プロダクトを消すのに失敗したときの文。プロダクトがない(404)ときは、文を出さずに読み直す。 */
export const PRODUCT_DELETE_FAILED_MESSAGE =
  "削除できませんでした。もう一度お試しください。";

/** プロダクトを戻すのに失敗した理由。`name_taken` は、生きている別のプロダクトに同じ名前があること。 */
type ProductRestoreFailure = "name_taken" | "not_found" | "network" | "server";

/**
 * プロダクトを元に戻すのに失敗したときの文。
 *
 * @param reason 失敗の理由。
 * @returns エラーのトーストの文。
 */
export function productRestoreFailureMessage(
  reason: ProductRestoreFailure,
): string {
  if (reason === "name_taken") {
    return "同じ名前のプロダクトがあるため戻せません。";
  }
  if (reason === "not_found") return PRODUCT_NOT_FOUND_MESSAGE;
  return RESTORE_FAILED_MESSAGE;
}

/**
 * 戻すのに失敗したとき、エラーのトーストに再試行の「元に戻す」を置くかを決める。
 *
 * 名前のぶつかりと、完全に消してあることは、何度試しても直らないので置かない。
 *
 * @param reason 失敗の理由。
 */
export function canRetryProductRestore(reason: ProductRestoreFailure): boolean {
  return reason === "network" || reason === "server";
}
