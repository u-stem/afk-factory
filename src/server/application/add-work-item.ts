import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { FieldError, Result } from "@/server/domain/validation";
import { createWorkItem } from "@/server/domain/work-item";

// 件数の決まりは、作業項目そのものではなく、このユースケースに置く。
// 後の別の入口（Issue など）から、条件なしで届いた項目も表せるようにするため。
const MIN_ACCEPTANCE_CRITERIA = 1;
const MAX_ACCEPTANCE_CRITERIA = 20;

type AddWorkItemInput = {
  readonly title: string;
  readonly kind: string;
  readonly description: string;
  readonly acceptanceCriteria: readonly string[];
};

export type AddWorkItem = (
  input: AddWorkItemInput,
) => Result<{ readonly id: string }>;

function countErrors(count: number): FieldError[] {
  if (count < MIN_ACCEPTANCE_CRITERIA) {
    return [
      {
        field: "acceptanceCriteria",
        code: "too_few",
        min: MIN_ACCEPTANCE_CRITERIA,
      },
    ];
  }
  if (count > MAX_ACCEPTANCE_CRITERIA) {
    return [
      {
        field: "acceptanceCriteria",
        code: "too_many",
        max: MAX_ACCEPTANCE_CRITERIA,
      },
    ];
  }
  return [];
}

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
    const created = createWorkItem({
      id: deps.idGenerator.generate(),
      title: input.title,
      kind: input.kind,
      description: input.description,
      createdAt: deps.clock.now(),
      acceptanceCriteria: input.acceptanceCriteria.map((text) => ({
        id: deps.idGenerator.generate(),
        text,
      })),
    });
    const countError = countErrors(input.acceptanceCriteria.length);
    if (!created.ok) {
      return { ok: false, errors: [...created.errors, ...countError] };
    }
    if (countError.length > 0) return { ok: false, errors: countError };

    deps.repository.add(created.value);
    return { ok: true, value: { id: created.value.id } };
  };
}
