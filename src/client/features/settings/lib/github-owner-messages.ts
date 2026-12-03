import type { GithubOwnerSaveFailure } from "@/client/features/settings/api/github-owners-api";
import {
  describeGithubOwnerError,
  githubOwnerLimitNote,
} from "@/client/features/settings/lib/github-owner-errors";

// 元に戻すのに、通信かサーバーの都合で失敗したときの文。
const RESTORE_FAILED_MESSAGE = "元に戻せませんでした。もう一度お試しください。";

/** owner を外すのに失敗したときの文。見つからない(404)ときは、文を出さずに読み直す。 */
export const GITHUB_OWNER_REMOVE_FAILED_MESSAGE =
  "外せませんでした。もう一度お試しください。";

/**
 * owner を登録したことの読み上げの文。
 *
 * 上限に達したら、そのことも続けて知らせる。入力欄と「追加」が押せない見た目になったことは、目でしか分からないため。
 *
 * @param name 登録した名前。
 * @param reachedLimit この登録で上限に達したときの、サーバーが返した上限。達していなければ省く。
 * @returns `aria-live` で読み上げる文。
 */
export function githubOwnerAddedMessage(
  name: string,
  reachedLimit?: number,
): string {
  const added = `${name} を追加しました。`;
  return reachedLimit === undefined
    ? added
    : `${added}${githubOwnerLimitNote(reachedLimit)}`;
}

/**
 * owner を外したことを知らせる文。
 *
 * @param name 外した名前。
 * @returns トーストの文。
 */
export function githubOwnerRemovedMessage(name: string): string {
  return `${name} を外しました。`;
}

/**
 * 外した owner を戻すのに失敗したときの文。
 *
 * @param failure 戻す API の失敗。`invalid` は、サーバーが返したエラーのコードから文を作る(登録済みか、上限)。
 * @returns エラーのトーストの文。
 */
export function githubOwnerRestoreFailureMessage(
  failure: GithubOwnerSaveFailure,
): string {
  if (failure.reason === "invalid") {
    const [first] = failure.errors;
    return first === undefined
      ? RESTORE_FAILED_MESSAGE
      : describeGithubOwnerError(first);
  }
  return RESTORE_FAILED_MESSAGE;
}

/**
 * owner を戻すのに失敗したとき、エラーのトーストに再試行の「元に戻す」を置くかを決める。
 *
 * 断られたこと(登録済み、上限)は、何度試しても直らないので置かない。
 *
 * @param reason 失敗の理由。
 */
export function canRetryGithubOwnerRestore(
  reason: GithubOwnerSaveFailure["reason"],
): boolean {
  return reason !== "invalid";
}
