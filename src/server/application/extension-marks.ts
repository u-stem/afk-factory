import type { ExtensionCheckOutcome } from "@/server/application/product-extension-checks";
import type {
  ExtensionBlock,
  StartBlocks,
} from "@/server/application/start-blocks";
import type { ProductExtension } from "@/server/domain/product";

/** 確かめの答えから決めた、着手してよいか。着手できなければ、付ける印を持つ。 */
type ExtensionStart =
  | { readonly ok: true; readonly fullName: string; readonly sha: string }
  | { readonly ok: false; readonly block: ExtensionBlock };

/**
 * 拡張リポジトリの確かめの答えから、着手してよいかと、着手できない印を決める。
 *
 * @param outcome 確かめの答え。
 * @param repository 印に持たせる、拡張リポジトリの名前。
 * @returns 着手してよければ、判定した名前とコミット。使ってはいけないか、取り込めないか、中身が正しくなければ、その印。
 */
export function extensionStartOf(
  outcome: ExtensionCheckOutcome,
  repository: string,
): ExtensionStart {
  switch (outcome.kind) {
    case "denied":
      return { ok: false, block: { reason: "extension_denied", repository } };
    case "unsynced":
      return {
        ok: false,
        block: { reason: "extension_unavailable", repository },
      };
    case "checked":
      return outcome.verdict.kind === "valid"
        ? { ok: true, fullName: outcome.fullName, sha: outcome.sha }
        : {
            ok: false,
            block: {
              reason: "extension_invalid",
              repository,
              issues: outcome.verdict.issues,
            },
          };
  }
}

/**
 * 拡張リポジトリの印が付いた項目のすべてを、確かめの新しい答えに揃える。正しければ外し、そうでなければ今の理由に替える。
 *
 * 待ちや枠のために着手の確かめが届かない項目も、設定の画面の行と同じ答えに従わせるため。
 * 印のない項目には付けない。印を初めて付けるのは、その項目の着手の確かめだけである。
 *
 * @param blocks 着手できない印の置き場。
 * @param link 確かめる前に読んだ拡張リポジトリ。
 * @param current 確かめた後に読み直した拡張リポジトリ。確かめが改名を書き戻すと、名前が変わる。外されたか、別のものに結び直されていれば、`link` の名前を使う。
 * @param outcome 確かめの答え。
 */
export function refreshExtensionMarks(
  blocks: Pick<StartBlocks, "replaceExtension">,
  link: ProductExtension,
  current: ProductExtension | null | undefined,
  outcome: ExtensionCheckOutcome,
): void {
  const name =
    current?.githubId === link.githubId ? current.fullName : link.fullName;
  const start = extensionStartOf(outcome, name);
  for (const marked of new Set([link.fullName, name])) {
    blocks.replaceExtension(marked, start.ok ? null : start.block);
  }
}
