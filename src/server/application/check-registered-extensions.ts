import { refreshExtensionMarks } from "@/server/application/extension-marks";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  ExtensionRound,
  ProductExtensionChecks,
} from "@/server/application/product-extension-checks";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { ProductExtension } from "@/server/domain/product";

/** 生きているプロダクトが結んだすべての拡張リポジトリの、中身を確かめる。 */
export type CheckRegisteredExtensions = (
  round: ExtensionRound,
) => Promise<void>;

/**
 * 生きているプロダクトが結んだ拡張リポジトリの中身を、着手の確かめの回の中で読むものを作る。
 *
 * 読んだ結果は、拡張リポジトリの確かめの記憶(`ProductExtensionChecks`)に残る。
 * 設定の画面の拡張リポジトリの行が、使ってはいけないこと、取り込めないこと、中身が正しくないことを言うときは、この記憶だけを読む。
 * 答えが得られたら、その拡張リポジトリの印が付いた項目も、同じ答えに揃える。着手の確かめが項目に届かない間も、行と食い違わないようにするため。
 * 正しいと分かっている拡張リポジトリは、取り込まない。作業項目の着手の直前に、取り込み直す。
 * 取り込む間隔は、記憶が持つ(`BLOCKED_RECHECK_MS`)。
 * 同じ拡張リポジトリを複数のプロダクトが結んでいても、1回だけ確かめる。
 *
 * @param deps 拡張リポジトリを持つプロダクトの保存先と、拡張リポジトリの確かめの記憶と、着手できない印の置き場。
 * @returns 回(`ExtensionRound`)を受け取り、拡張リポジトリを順に確かめる関数。
 */
export function createCheckRegisteredExtensions(deps: {
  readonly products: Pick<ProductRepository, "listLiveExtensions">;
  readonly checks: Pick<ProductExtensionChecks, "last">;
  readonly blocks: Pick<StartBlocks, "replaceExtension">;
}): CheckRegisteredExtensions {
  return async (round) => {
    const links = new Map<string, ProductExtension>();
    for (const link of deps.products.listLiveExtensions()) {
      links.set(link.githubId, link);
    }
    for (const link of links.values()) {
      const last = deps.checks.last(link.githubId);
      const valid = last?.kind === "checked" && last.verdict.kind === "valid";
      if (valid) continue;
      const outcome = await round.check(link, { throttle: true });
      // 問い合わせられなければ、何も学んでいないので、印を変えない。
      if (outcome.kind === "unverified") continue;
      const current = deps.products
        .listLiveExtensions()
        .find(({ githubId }) => githubId === link.githubId);
      refreshExtensionMarks(deps.blocks, link, current, outcome);
    }
  };
}
