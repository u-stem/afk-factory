import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import {
  canRedraft,
  latestPreparation,
  newAttempt,
  type ShownPreparation,
} from "@/server/domain/repository-preparation";

export type RedraftPreparation = (
  productId: string,
  repositoryId: string,
  shown: ShownPreparation,
) =>
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "stale" };

/**
 * 人が、設定の案を作り直させるユースケースを作る。
 *
 * 画面が見せた最新の試みが、承認待ち、やめた、失敗のときと、設定のファイルがないと分かった済みのときだけ受ける。見せた試みと版が今のものと違えば、受けない(`stale`)。
 * 承認待ちなら、見せた案をやめたにする。済みの試みは書き換えない。人のきっかけの順番待ちの試みを足し、着手を確かめさせる(`onMayStart`)。
 * 案作りは、自動進行が切れていても始まる(docs/factory/preparation.md の「始める時」)。
 * 読んでから書くまでは同期で走るので、その間に試みが替わることはない。
 *
 * @param deps プロダクトの保存先、準備の保存先、設定のファイルの確かめの記憶、時刻、ID、着手を確かめさせる関数。
 * @returns プロダクト、リポジトリの行の ID、画面が見せた試みを受け取り、結果を返す関数。
 */
export function createRedraftPreparation(deps: {
  readonly products: Pick<ProductRepository, "findById">;
  readonly preparations: Pick<PreparationRecords, "list" | "add" | "update">;
  readonly configs: Pick<RepositoryConfigs, "last">;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly onMayStart: () => void;
}): RedraftPreparation {
  return (productId, repositoryId, shown) => {
    const repository = deps.products
      .findById(productId)
      ?.repositories.find((row) => row.id === repositoryId);
    if (repository === undefined) return { ok: false, reason: "not_found" };
    const latest = latestPreparation(repository, deps.preparations.list());
    if (
      latest === undefined ||
      !canRedraft(
        latest,
        shown,
        deps.configs.last(repository.fullName)?.read.kind === "missing",
      )
    ) {
      return { ok: false, reason: "stale" };
    }
    const now = deps.clock.now();
    if (
      latest.state === "awaiting_approval" &&
      !deps.preparations.update(latest.id, "awaiting_approval", {
        state: "dismissed",
        finishedAt: now,
        updatedAt: now,
      })
    ) {
      return { ok: false, reason: "stale" };
    }
    deps.preparations.add(
      newAttempt({
        id: deps.ids.generate(),
        repository,
        trigger: "human",
        baseSha: null,
        now,
      }),
    );
    deps.onMayStart();
    return { ok: true };
  };
}
