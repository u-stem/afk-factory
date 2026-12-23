import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ProductExtensionChecks } from "@/server/application/product-extension-checks";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { GhFailure } from "@/server/domain/gh-failure";

export type RecheckProductExtension = (productId: string) => Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" }
  | {
      readonly ok: false;
      readonly reason: "unavailable";
      readonly failure: GhFailure;
    }
>;

/**
 * 画面の「再確認」で、プロダクトの拡張リポジトリを、その場で取り込み直して、中身を読み直すユースケースを作る。
 *
 * 覚えた答えは使わず、取り込む間隔にもよらず、GitHub に問い合わせ直して、既定のブランチの今の先頭を読み直す。
 * 最後の答えは、新しい答えが得られるまで残す。行が、問い合わせられない間も、前の理由を出し続けるため。
 * 読み直して正しいと分かったら、その拡張リポジトリの印をすぐ外す。
 * 使ってはいけないか、取り込めないか、正しくないままのときは、印をそのまま残し、理由が変わっていても、次の着手の確かめが付け替える。行は、読み直した答えを出す。
 * どちらの場合も、着手を確かめさせる(`onMayStart`)。
 * 取り込むのは、git の錠の中で行う。着手の確かめと同じ複製を取り込むため。
 * 使ってはいけなくても、取り込めなくても、成功として返す。行がその理由を出す。
 * GitHub に問い合わせられなければ、何も変えずに、失敗の種類を返す。着手も確かめさせない。
 *
 * @param deps プロダクトの保存先、拡張リポジトリの確かめの記憶、着手できない印の置き場、git の錠、着手を確かめさせる関数。
 * @returns プロダクトの ID を受け取り、結果を返す関数。プロダクトがないか、拡張リポジトリを結んでいなければ `not_found`、GitHub に問い合わせられなければ `unavailable`。
 */
export function createRecheckProductExtension(deps: {
  readonly products: Pick<ProductRepository, "findById">;
  readonly extensionChecks: Pick<
    ProductExtensionChecks,
    "beginRound" | "invalidate"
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
    deps.extensionChecks.invalidate(extension.githubId);
    const outcome = await deps.gitTurn(() =>
      deps.extensionChecks.beginRound().check(extension, { throttle: false }),
    );
    // GitHub に問い合わせられなければ、何も学んでいない。印も、行の前の答えも、そのまま残す。
    if (outcome.kind === "unverified") {
      return { ok: false, reason: "unavailable", failure: outcome.failure };
    }
    if (outcome.kind === "checked" && outcome.verdict.kind === "valid") {
      deps.blocks.clearExtension(outcome.fullName);
      deps.blocks.clearExtension(extension.fullName);
    }
    deps.onMayStart();
    return { ok: true };
  };
}
