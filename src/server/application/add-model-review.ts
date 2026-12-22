import { resolveAuditItemDestination } from "@/server/application/audit-item-destination";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ModelReviewStore } from "@/server/application/ports/model-review-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import { modelReviewText } from "@/server/domain/model-review";
import { instructedModelsOf } from "@/server/domain/run-launch";

export type AddModelReview = () => Promise<void>;

/**
 * 初めて動いたモデルごとに、指示を見直す作業項目を、保留で1つ足すユースケースを作る。
 *
 * 1回分の流れは、次のとおりである。
 * 1. 設定の行き先(`auditItemDestination`)が使えなければ、何も記録せずに終える。後で行き先を選ぶと、それまでに現れたモデルの分を、まとめて足す
 * 2. 起動の記録から、指示に従ったモデルの名前を集め(`instructedModelsOf`)、知らせ済みの名前を除く
 * 3. 名前ごとに、決まった文のタイトルと説明を作り(`modelReviewText`)、作業項目の決まりに合うかを、画面や MCP の入口と同じ道具で確かめる。合わなければ、名前も記録せず、ログに出す
 * 4. 名前の記録と、作業項目(種別は改善、状態は保留、追加元は `improvement`)を、1つのトランザクションで書く
 *
 * エージェントは起こさず、指示も書き換えず、GitHub にも書かない。足した項目は保留なので、実行は始まらない。
 * 自動進行の入切は見ない。保留の項目を足すだけで、何も始めないため。
 * 例外は `onError` に渡し、その回を終える。渡す側は、例外の文をログに書かない。
 *
 * @param deps 設定とプロダクトの保存先、起動のモデルと知らせ済みの名前の保存先、時刻と ID の ports、サーバーを止めたか、記録の出し先。
 * @returns 1回分を流す関数。
 */
export function createAddModelReview(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly products: Pick<ProductRepository, "findById">;
  readonly reviews: ModelReviewStore;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly isStopped: () => boolean;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): AddModelReview {
  const assembler = createWorkItemAssembler(deps);

  return async () => {
    if (deps.isStopped()) return;
    try {
      const destination = resolveAuditItemDestination(
        deps.settings.get().auditItemDestination,
        deps.products,
      );
      if (destination === undefined) return;
      const reviewed = new Set(deps.reviews.listReviewed());
      const models = new Set(
        deps.reviews.listLaunchModels().flatMap(instructedModelsOf),
      );
      for (const model of models) {
        if (reviewed.has(model)) continue;
        if (deps.isStopped()) return;
        const fields = assembler.validate({
          ...modelReviewText(model),
          kind: "chore",
          productId: destination.productId,
          repository: destination.repository,
        });
        if (!fields.ok) {
          deps.log(
            `Skipped the instruction review for the model ${model}: could not place it`,
          );
          continue;
        }
        const added = deps.reviews.add({
          item: assembler.assemble(fields.value, {
            source: "improvement",
            status: "on_hold",
          }),
          model,
        });
        if (added) {
          deps.log(`Added an instruction review for the model ${model}`);
        }
      }
    } catch (error) {
      deps.onError(error);
    }
  };
}
