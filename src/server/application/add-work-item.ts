import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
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
 * @param deps 保存先と、時刻と ID の ports。
 * @returns 値が決まりに合えば保存して ID を返し、合わなければ理由をすべて返す関数。
 */
export function createAddWorkItem(deps: {
  readonly repository: WorkItemRepository;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}): AddWorkItem {
  return (input) => {
    // 決まりに合うと分かってから、ID と時刻を使う。合わない入力で ID を使い切らないため。
    const fields = validateWorkItemInput(input);
    if (!fields.ok) return fields;

    const item = createWorkItem(fields.value, {
      generateId: () => deps.idGenerator.generate(),
      now: () => deps.clock.now(),
    });
    deps.repository.add(item);
    return { ok: true, value: { id: item.id } };
  };
}
