import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { PreparationActionResult } from "@/server/application/preparation-action";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import { newAttempt } from "@/server/domain/repository-preparation";

export type RequestDraft = (
  productId: string,
  repositoryId: string,
) => PreparationActionResult;

/**
 * 人が、試みのないリポジトリに、設定の案を作らせるユースケースを作る。
 *
 * 試みがなく、設定のファイルがないと分かっているリポジトリだけ受ける。違えば受けない(`stale`)。
 * 設定のファイルを読んでいなければ、ないとは言えないので受けない。
 * 人のきっかけの順番待ちの試みを足し、着手を確かめさせる(`onMayStart`)。
 * 案作りは、自動進行が切れていても始まる(docs/factory/preparation.md の「始める時」)。
 * 始める直前に取り込み直し、設定のファイルが現れていれば、案を作らずに順番待ちを済みにする。
 * 読んでから書くまでは同期で走るので、その間に試みが足されることはない。
 *
 * @param deps プロダクトの保存先、リポジトリの準備の保存先、設定のファイルの確かめの記憶、時刻、ID、着手を確かめさせる関数。
 * @returns プロダクトとリポジトリの行の ID を受け取り、結果を返す関数。
 */
export function createRequestDraft(deps: {
  readonly products: Pick<ProductRepository, "findById">;
  readonly preparations: Pick<PreparationRecords, "latest" | "add">;
  readonly configs: Pick<RepositoryConfigs, "last">;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly onMayStart: () => void;
}): RequestDraft {
  return (productId, repositoryId) => {
    const repository = deps.products
      .findById(productId)
      ?.repositories.find((row) => row.id === repositoryId);
    if (repository === undefined) return { ok: false, reason: "not_found" };
    if (
      deps.preparations.latest(repository) !== undefined ||
      deps.configs.last(repository.fullName)?.read.kind !== "missing"
    ) {
      return { ok: false, reason: "stale" };
    }
    deps.preparations.add(
      newAttempt({
        id: deps.ids.generate(),
        repository,
        trigger: "human",
        baseSha: null,
        now: deps.clock.now(),
      }),
    );
    deps.onMayStart();
    return { ok: true };
  };
}
