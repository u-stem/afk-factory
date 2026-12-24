import type {
  ExtensionRestoreFailure,
  ProductRestoreFailure,
  RepositoryRestoreFailure,
} from "@/client/features/products/api/products-api";
import {
  describeExtensionError,
  describeRepositoryError,
  PRODUCT_NOT_FOUND_MESSAGE,
} from "@/client/features/products/lib/product-errors";
import type { QuotedMessage } from "@/client/lib/quoted-message";

// 元に戻すのに、通信かサーバーの都合で失敗したときの文。
const RESTORE_FAILED_MESSAGE = "元に戻せませんでした。もう一度お試しください。";

/**
 * プロダクトを消したことを知らせる文(`「<名前>」を削除しました`)。作業項目と同じく、名前をかぎ括弧で囲む。
 *
 * 名前と後ろの文を分けて返す。長い名前でも、トーストが名前だけを切り、「削除しました」を残せるようにするため。
 *
 * @param name 消したプロダクトの名前。
 * @param checksSwitchedOff 入にしていた定期の確認を、一緒に切にしたか。「元に戻す」でも入に戻らないので、伝える。
 * @returns 括弧に入れる名前と、括弧の後ろの文。
 */
export function productDeletedMessage(
  name: string,
  checksSwitchedOff: boolean,
): QuotedMessage {
  return {
    quoted: name,
    after: checksSwitchedOff
      ? "を削除しました。定期の確認は切になりました。"
      : "を削除しました",
  };
}

/**
 * プロダクトを消す前の確認のダイアログの見出し。
 *
 * @param name 消すプロダクトの名前。
 * @returns 見出しの文。
 */
export function deleteConfirmationTitle(name: string): string {
  return `「${name}」を削除しますか？`;
}

/**
 * プロダクトを消す前の確認のダイアログの説明。
 *
 * @param workItemCount 属する作業項目のうち、生きているものの数。1 以上。
 * @returns 未定になる作業項目の数を伝える文。
 */
export function unassignedWorkItemsMessage(workItemCount: number): string {
  return `${workItemCount}件の作業項目が未定になります。`;
}

/** プロダクトを消すのに失敗したときの文。プロダクトがない(404)ときは、文を出さずに読み直す。 */
export const PRODUCT_DELETE_FAILED_MESSAGE =
  "削除できませんでした。もう一度お試しください。";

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

/**
 * リポジトリを登録したことの読み上げの文。
 *
 * @param fullName 登録したリポジトリの正式な `owner/name`。
 * @returns `aria-live` で読み上げる文。
 */
export function repositoryAddedMessage(fullName: string): string {
  return `${fullName} を追加しました。`;
}

/**
 * リポジトリを外したことを知らせる文。
 *
 * @param fullName 外したリポジトリの `owner/name`。
 * @param checksRemoved 定期の確認の流し方も、一緒に消えたか。「元に戻す」でも戻らないので、伝える。
 * @returns トーストの文。
 */
export function repositoryRemovedMessage(
  fullName: string,
  checksRemoved: boolean,
): string {
  const removed = `${fullName} を外しました。`;
  return checksRemoved ? `${removed}定期の確認の設定も消えました。` : removed;
}

/** リポジトリを外すのに失敗したときの文。見つからない(404)ときは、文を出さずに読み直す。 */
export const REPOSITORY_REMOVE_FAILED_MESSAGE =
  "外せませんでした。もう一度お試しください。";

/**
 * 外したリポジトリを戻すのに失敗したときの文。
 *
 * @param failure 戻す API の失敗。`invalid` と `unavailable` は、サーバーが返したエラーのコードから文を作る。
 * @returns エラーのトーストの文。
 */
export function repositoryRestoreFailureMessage(
  failure: RepositoryRestoreFailure,
): string {
  if (failure.reason === "invalid" || failure.reason === "unavailable") {
    const [first] = failure.errors;
    return first === undefined
      ? RESTORE_FAILED_MESSAGE
      : describeRepositoryError(first);
  }
  if (failure.reason === "not_found") return PRODUCT_NOT_FOUND_MESSAGE;
  return RESTORE_FAILED_MESSAGE;
}

/**
 * リポジトリを戻すのに失敗したとき、エラーのトーストに再試行の「元に戻す」を置くかを決める。
 *
 * 断られたこと(400)と、プロダクトがもうないことは、何度試しても直らないので置かない。gh で問い合わせられなかったこと(503)は、やり直せば戻ることがあるので置く。
 *
 * @param reason 失敗の理由。
 */
export function canRetryRepositoryRestore(
  reason: RepositoryRestoreFailure["reason"],
): boolean {
  return (
    reason === "network" || reason === "server" || reason === "unavailable"
  );
}

/**
 * 拡張リポジトリを結んだことの読み上げの文。
 *
 * @param fullName 結んだリポジトリの正式な `owner/name`。
 * @returns `aria-live` で読み上げる文。
 */
export function extensionBoundMessage(fullName: string): string {
  return `${fullName} を拡張リポジトリに結びました。`;
}

/**
 * 拡張リポジトリを外したことを知らせる文。
 *
 * @param fullName 外したリポジトリの `owner/name`。
 * @returns トーストの文。
 */
export function extensionRemovedMessage(fullName: string): string {
  return `${fullName} を拡張リポジトリから外しました。`;
}

/**
 * 外した拡張リポジトリを結び直すのに失敗したときの文。
 *
 * @param failure 結び直す API の失敗。`invalid` と `unavailable` は、サーバーが返したエラーのコードから文を作る。
 *   `occupied` は、今は別のリポジトリを結んでいることを、1文で言う。
 * @returns エラーのトーストの文。
 */
export function extensionRestoreFailureMessage(
  failure: ExtensionRestoreFailure,
): string {
  if (failure.reason === "occupied") {
    return "別のリポジトリを結んであるので戻せません。";
  }
  if (failure.reason === "invalid" || failure.reason === "unavailable") {
    const [first] = failure.errors;
    return first === undefined
      ? RESTORE_FAILED_MESSAGE
      : describeExtensionError(first);
  }
  if (failure.reason === "not_found") return PRODUCT_NOT_FOUND_MESSAGE;
  return RESTORE_FAILED_MESSAGE;
}

/**
 * 拡張リポジトリを結び直すのに失敗したとき、エラーのトーストに再試行の「元に戻す」を置くかを決める。
 *
 * 断られたこと、別のリポジトリを結んでいること、プロダクトがもうないことは、何度試しても直らないので置かない。gh で問い合わせられなかったことは、やり直せば戻ることがあるので置く。
 *
 * @param reason 失敗の理由。
 */
export function canRetryExtensionRestore(
  reason: ExtensionRestoreFailure["reason"],
): boolean {
  return (
    reason === "network" || reason === "server" || reason === "unavailable"
  );
}

/**
 * 拡張リポジトリを結び直すのに失敗したとき、画面を読み直すかを決める。
 *
 * 断られたこと(別のタブで作業するリポジトリにしたなど)と、別のリポジトリを結んでいたことは、今の状態を出すために読み直す。
 *
 * @param reason 失敗の理由。
 */
export function reloadsOnExtensionRestoreFailure(
  reason: ExtensionRestoreFailure["reason"],
): boolean {
  return reason === "invalid" || reason === "occupied";
}

/**
 * 作業の途中の項目が使うリポジトリを、外そうとしたときの文。
 *
 * 作業の途中とは、進行中、一時停止、確認待ちと、元に戻すと一時停止に戻る中止である(docs/ui/products.md)。
 * 状態を並べないのは、トーストの2行に収め、「外せません」まで見せるため。
 */
export const REPOSITORY_IN_USE_MESSAGE =
  "作業の途中の項目が使っているので外せません。";

/**
 * リポジトリを外す前の確認のダイアログの見出し。
 *
 * @param fullName 外すリポジトリの `owner/name`。
 * @returns 見出しの文。
 */
export function removeRepositoryConfirmationTitle(fullName: string): string {
  return `「${fullName}」を外しますか？`;
}

/**
 * リポジトリを外す前の確認のダイアログの説明。
 *
 * @param workItemCount リポジトリを使う、着手待ち、失敗、マージ後の CI 待ちの作業項目の数。1 以上。
 * @returns 外した後に起きることと、その作業項目の数を伝える文。
 */
export function removeRepositoryConfirmationMessage(
  workItemCount: number,
): string {
  return `着手待ち、失敗、マージ後の CI 待ちの${workItemCount}件の作業項目がこのリポジトリを選んでいます。外すと、着手待ちと失敗の項目はリポジトリを選び直すまで始まりません。マージ後の CI 待ちの項目は、CI を待たずに完了になります。`;
}
