import type { ExtensionCheckOutcome } from "@/server/application/product-extension-checks";
import type {
  ExtensionBlock,
  StartBlocks,
} from "@/server/application/start-blocks";

/** 確かめの答えから決めた、着手してよいか。着手できなければ、付ける印を持つ。 */
type ExtensionStart =
  | { readonly ok: true; readonly fullName: string; readonly sha: string }
  | { readonly ok: false; readonly block: ExtensionBlock };

/**
 * 拡張リポジトリの確かめの答えから、着手してよいかと、着手できない印を決める。
 *
 * @param outcome 確かめの答え。
 * @param githubId 確かめた拡張リポジトリの GitHub の ID。印に持たせる。
 * @returns 着手してよければ、判定した名前とコミット。使ってはいけないか、取り込めないか、中身が正しくなければ、その印。
 */
export function extensionStartOf(
  outcome: ExtensionCheckOutcome,
  githubId: string,
): ExtensionStart {
  switch (outcome.kind) {
    case "denied":
      return { ok: false, block: { reason: "extension_denied", githubId } };
    case "unsynced":
      return {
        ok: false,
        block: { reason: "extension_unavailable", githubId },
      };
    case "checked":
      return outcome.verdict.kind === "valid"
        ? { ok: true, fullName: outcome.fullName, sha: outcome.sha }
        : {
            ok: false,
            block: {
              reason: "extension_invalid",
              githubId,
              issues: outcome.verdict.issues,
            },
          };
  }
}

/**
 * 拡張リポジトリの印が付いたタスクのすべてを、確かめの新しい答えに揃える。正しければ外し、そうでなければ今の理由に替える。
 *
 * 待ちや枠のために着手の確かめが届かないタスクも、設定の画面の行と同じ答えに従わせるため。
 * 同じ名前でも、GitHub の ID が違う拡張リポジトリの印は変えない。
 * 印のないタスクには付けない。印を初めて付けるのは、そのタスクの着手の確かめだけである。
 *
 * @param blocks 着手できない印の置き場。
 * @param githubId 確かめた拡張リポジトリの GitHub の ID。この ID の印だけを揃える。
 * @param outcome 確かめの答え。
 */
export function refreshExtensionMarks(
  blocks: Pick<StartBlocks, "replaceExtension">,
  githubId: string,
  outcome: ExtensionCheckOutcome,
): void {
  const start = extensionStartOf(outcome, githubId);
  blocks.replaceExtension(githubId, start.ok ? null : start.block);
}
