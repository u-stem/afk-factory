import type { ExtensionCheckOutcome } from "@/server/application/product-extension-checks";
import type { ExtensionIssues } from "@/server/domain/extension-issue";
import type { RepositoryDenial } from "@/server/domain/repository-access";

/**
 * 拡張リポジトリを使ってはいけない理由か、取り込めない理由。
 *
 * - `sync`: gh と git の失敗である。ネットワークや認証、消された、権限がないなどを含む
 * - `empty`: コミットが1つもない
 * - `RepositoryDenial`: GitHub が、使ってはいけないと答えた(消された、別の持ち主に移った、push の権限がない、アーカイブされた)
 */
type ExtensionUnavailableCause = "sync" | "empty" | RepositoryDenial;

/**
 * 拡張リポジトリの単位で、それを結んだプロダクトの作業項目のすべてを着手できなくしているもの。
 *
 * 作業項目の側の着手できない理由(`start-blocker.ts` の `extension_denied`、`extension_unavailable`、`extension_invalid`)と、同じ原因を指す。
 * 設定の画面の拡張リポジトリの行は、それを作業項目より先に出す。
 */
export type ExtensionBlocker =
  /** 拡張リポジトリを使えない。`cause` が理由。 */
  | {
      readonly kind: "unavailable";
      readonly cause: ExtensionUnavailableCause;
    }
  /** 既定のブランチの先頭の中身が、読めないか、形に合わない。悪いファイルを持つ。 */
  | { readonly kind: "invalid"; readonly issues: ExtensionIssues };

/**
 * 使ってはいけない理由か、取り込めない理由を、確かめの答えから決める。
 *
 * @param outcome 使ってはいけない答え(`denied`)か、取り込めない答え(`unsynced`)。
 */
function unavailableCause(
  outcome: Extract<ExtensionCheckOutcome, { kind: "denied" | "unsynced" }>,
): ExtensionUnavailableCause {
  if (outcome.kind === "denied") return outcome.reason;
  return outcome.empty ? "empty" : "sync";
}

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
  if (outcome.kind !== "checked") {
    return { kind: "unavailable", cause: unavailableCause(outcome) };
  }
  return outcome.verdict.kind === "invalid"
    ? { kind: "invalid", issues: outcome.verdict.issues }
    : null;
}
