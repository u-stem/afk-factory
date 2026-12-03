import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { Result } from "@/server/domain/validation";
import {
  createWorkItem,
  validateWorkItemInput,
} from "@/server/domain/work-item";

type AddWorkItemInput = {
  readonly title: string;
  readonly kind: string;
  readonly description: string;
  /** null なら未定。 */
  readonly productId: string | null;
  /** 選んだリポジトリの正式な表記。null なら選んでいない。 */
  readonly repository: string | null;
};

export type AddWorkItem = (
  input: AddWorkItemInput,
) => Result<{ readonly id: string }>;

/**
 * 作業項目を追加するユースケースを作る。
 *
 * 返す関数は、値の形（文字列か、配列か）を呼び出し側が検査済みであるとする。
 * ここで検査するのは、値が決まりに合うかどうかだけである。
 *
 * @param deps 保存先、プロダクトの保存先、時刻と ID の ports。プロダクトの保存先は、送られたプロダクトが生きているかと、リポジトリがそのプロダクトにあるかを確かめるのに使う。
 * @returns 値が決まりに合えば保存して ID を返し、合わなければ理由をすべて返す関数。
 */
export function createAddWorkItem(deps: {
  readonly repository: WorkItemRepository;
  readonly products: Pick<ProductRepository, "findById">;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}): AddWorkItem {
  return (input) => {
    // 決まりに合うと分かってから、ID と時刻を使う。合わない入力で ID を使い切らないため。
    // bun:sqlite は同期で、このユースケースも同期で走る。確かめてから書くまでに、プロダクトは消されない。
    const fields = validateWorkItemInput(input, (productId) =>
      deps.products
        .findById(productId)
        ?.repositories.map((repository) => repository.fullName),
    );
    if (!fields.ok) return fields;

    const item = createWorkItem(fields.value, {
      generateId: () => deps.idGenerator.generate(),
      now: () => deps.clock.now(),
    });
    deps.repository.add(item);
    return { ok: true, value: { id: item.id } };
  };
}
