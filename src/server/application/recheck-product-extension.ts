import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ProductExtensionChecks } from "@/server/application/product-extension-checks";
import type { StartBlocks } from "@/server/application/start-blocks";

export type RecheckProductExtension = (
  productId: string,
) => Promise<
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" }
>;

/**
 * 画面の「再確認」で、プロダクトの拡張リポジトリを、その場で取り込み直して、中身を読み直すユースケースを作る。
 *
 * 覚えた答えは使わず、取り込む間隔にもよらず、GitHub に問い合わせ直して、既定のブランチの今の先頭を読み直す。
 * 読み直して正しいと分かったら、その拡張リポジトリの印をすぐ外す。
 * 取り込めないか、正しくないままのときは、印をそのまま残す。行は、読み直した答えを出す。
 * どちらの場合も、着手を確かめさせる(`onMayStart`)。
 * 取り込むのは、git の錠の中で行う。着手の確かめと同じ複製を取り込むため。
 * 取り込めなくても、GitHub に問い合わせられなくても、成功として返す。行がその理由を出す。
 *
 * @param deps プロダクトの保存先、拡張リポジトリの確かめの記憶、着手できない印の置き場、git の錠、着手を確かめさせる関数。
 * @returns プロダクトの ID を受け取り、結果を返す関数。プロダクトがないか、拡張リポジトリを結んでいなければ `not_found`。
 */
export function createRecheckProductExtension(deps: {
  readonly products: Pick<ProductRepository, "findById">;
  readonly extensionChecks: Pick<
    ProductExtensionChecks,
    "beginRound" | "forget"
  >;
  readonly blocks: Pick<StartBlocks, "clearExtension">;
  readonly gitTurn: <T>(task: () => Promise<T>) => Promise<T>;
  readonly onMayStart: () => void;
}): RecheckProductExtension {
  return async (productId) => {
    const extension = deps.products.findById(productId)?.extension;
    if (extension === undefined || extension === null) {
      return { ok: false, reason: "not_found" };
    }
    deps.extensionChecks.forget(extension.githubId);
    const outcome = await deps.gitTurn(() =>
      deps.extensionChecks.beginRound().check(extension, { throttle: false }),
    );
    if (outcome.kind === "checked" && outcome.verdict.kind === "valid") {
      deps.blocks.clearExtension(outcome.fullName);
      deps.blocks.clearExtension(extension.fullName);
    }
    deps.onMayStart();
    return { ok: true };
  };
}
