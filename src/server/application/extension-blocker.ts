import type { ExtensionCheckOutcome } from "@/server/application/product-extension-checks";
import type { ExtensionIssues } from "@/server/domain/extension-issue";

/**
 * 拡張リポジトリの単位で、それを結んだプロダクトの作業項目のすべてを着手できなくしているもの。
 *
 * 作業項目の側の着手できない理由(`start-blocker.ts` の `extension_unavailable` と `extension_invalid`)と、同じ原因を指す。
 * 設定の画面の拡張リポジトリの行は、それを作業項目より先に出す。
 */
export type ExtensionBlocker =
  /** 拡張リポジトリを取り込めない。消されたか、権限がないか、gh と git の失敗である。 */
  | { readonly kind: "unavailable" }
  /** 既定のブランチの先頭の中身が、読めないか、形に合わない。悪いファイルを持つ。 */
  | { readonly kind: "invalid"; readonly issues: ExtensionIssues };

/**
 * 行に出す、拡張リポジトリの単位の、着手できない理由を決める。
 *
 * 新しく取り込まない。拡張リポジトリの確かめの記憶の、最後の答えだけを読む。
 *
 * @param outcome 最後の確かめの答え。まだ確かめていなければ undefined。
 * @returns 着手できない理由。なければ null。まだ確かめていないときも null。
 */
export function extensionBlocker(
  outcome: ExtensionCheckOutcome | undefined,
): ExtensionBlocker | null {
  if (outcome === undefined) return null;
  if (outcome.kind === "unsynced") return { kind: "unavailable" };
  return outcome.verdict.kind === "invalid"
    ? { kind: "invalid", issues: outcome.verdict.issues }
    : null;
}
