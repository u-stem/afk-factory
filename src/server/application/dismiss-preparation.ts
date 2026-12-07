import type { Clock } from "@/server/application/ports/clock";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RedraftPreparation } from "@/server/application/redraft-preparation";
import {
  canDismiss,
  latestPreparation,
} from "@/server/domain/repository-preparation";

export type DismissPreparation = RedraftPreparation;

/**
 * 人が、承認待ちの設定の案をやめるユースケースを作る。
 *
 * 画面が見せた最新の試みが承認待ちで、試みと版が今のものと同じときだけ、やめたにする。違えば受けない(`stale`)。
 * やめた後は、自動では案を作らない。着手は確かめさせない。
 *
 * @param deps プロダクトの保存先、準備の保存先、時刻。
 * @returns プロダクト、リポジトリの行の ID、画面が見せた試みを受け取り、結果を返す関数。
 */
export function createDismissPreparation(deps: {
  readonly products: Pick<ProductRepository, "findById">;
  readonly preparations: Pick<PreparationRecords, "list" | "update">;
  readonly clock: Clock;
}): DismissPreparation {
  return (productId, repositoryId, shown) => {
    const repository = deps.products
      .findById(productId)
      ?.repositories.find((row) => row.id === repositoryId);
    if (repository === undefined) return { ok: false, reason: "not_found" };
    const latest = latestPreparation(repository, deps.preparations.list());
    if (latest === undefined || !canDismiss(latest, shown)) {
      return { ok: false, reason: "stale" };
    }
    const now = deps.clock.now();
    const updated = deps.preparations.update(latest.id, "awaiting_approval", {
      state: "dismissed",
      finishedAt: now,
      updatedAt: now,
    });
    return updated ? { ok: true } : { ok: false, reason: "stale" };
  };
}
