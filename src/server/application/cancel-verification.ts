import type { Clock } from "@/server/application/ports/clock";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RedraftPreparation } from "@/server/application/redraft-preparation";
import {
  canCancelVerification,
  latestPreparation,
} from "@/server/domain/repository-preparation";

export type CancelVerification = RedraftPreparation;

/**
 * 人が、確かめの順番待ちを中止するユースケースを作る。
 *
 * 画面が見せた最新の試みが確かめの順番待ちで、試みと版が今のものと同じときだけ、承認待ちへ戻す。違えば受けない(`stale`)。
 * 版を1つ上げ、承認した設定は残す(ダイアログが前の中身から開くため)。
 *
 * @param deps プロダクトの保存先、準備の保存先、時刻。
 * @returns プロダクト、リポジトリの行の ID、画面が見せた試みを受け取り、結果を返す関数。
 */
export function createCancelVerification(deps: {
  readonly products: Pick<ProductRepository, "findById">;
  readonly preparations: Pick<PreparationRecords, "list" | "update">;
  readonly clock: Clock;
}): CancelVerification {
  return (productId, repositoryId, shown) => {
    const repository = deps.products
      .findById(productId)
      ?.repositories.find((row) => row.id === repositoryId);
    if (repository === undefined) return { ok: false, reason: "not_found" };
    const latest = latestPreparation(repository, deps.preparations.list());
    if (latest === undefined || !canCancelVerification(latest, shown)) {
      return { ok: false, reason: "stale" };
    }
    const updated = deps.preparations.update(latest.id, "verify_queued", {
      state: "awaiting_approval",
      version: latest.version + 1,
      updatedAt: deps.clock.now(),
    });
    return updated ? { ok: true } : { ok: false, reason: "stale" };
  };
}
