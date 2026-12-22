import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { Result } from "@/server/domain/validation";
import {
  createWorkItem,
  type NewWorkItem,
  validateWorkItemInput,
  type ValidWorkItemInput,
  type WorkItemKind,
} from "@/server/domain/work-item";

/** `validate` が受ける入力。画面、MCP、端末、Issue のどの入口も、同じ形で渡す。 */
type WorkItemFields = Parameters<typeof validateWorkItemInput>[0];

/** `assemble` が受ける、入口と、作った直後の状態。 */
type WorkItemEntry = Parameters<typeof createWorkItem>[2];

export type WorkItemAssembler = {
  /**
   * 入力が、作業項目の決まりに合うかを確かめる。
   *
   * ID は使わない。合わない入力で ID を使い切らないため。時刻は、開始日時を確かめるときだけ読む。
   * プロダクトとリポジトリは、プロダクトの保存先で確かめる。
   * 原因の項目は、作業項目の保存先で確かめる。保存先を渡さないときは、原因の項目を結べない。
   *
   * @param input 確かめる入力。
   * @param acceptedKinds 受ける種別。省くと、人の入口から足せる種別(`ADDABLE_KINDS`)。
   * @returns 決まりに合えば空白を除いた入力を、合わなければ理由をすべて返す。
   */
  readonly validate: (
    input: WorkItemFields,
    acceptedKinds?: readonly WorkItemKind[],
  ) => Result<ValidWorkItemInput>;

  /**
   * 決まりに合う入力から、新しい作業項目を作る。ID と時刻を、1回ずつ使う。
   *
   * @param fields `validate` が返した入力。
   * @param entry 作った入口と、作った直後の状態。
   */
  readonly assemble: (
    fields: ValidWorkItemInput,
    entry: WorkItemEntry,
  ) => NewWorkItem;
};

/**
 * 新しい作業項目を、入口によらずに同じ決まりで作る道具を作る。
 *
 * 確かめる(`validate`)と作る(`assemble`)を、分けて渡す。
 * 入口によっては、確かめた後、作る前に、足してよいかを決めるため(Issue からの追加の上限)。
 * 保存はしない。保存は、入口ごとに決める。
 *
 * @param deps プロダクトの保存先、時刻と ID の ports。作業項目の保存先は、原因の項目を引くのに使う。
 */
export function createWorkItemAssembler(deps: {
  readonly products: Pick<ProductRepository, "findById">;
  readonly repository?: Pick<WorkItemRepository, "findById">;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}): WorkItemAssembler {
  return {
    validate: (input, acceptedKinds) =>
      validateWorkItemInput(
        input,
        (productId) =>
          deps.products
            .findById(productId)
            ?.repositories.map((repository) => repository.fullName),
        acceptedKinds,
        (id) => deps.repository?.findById(id),
        () => deps.clock.now(),
      ),
    assemble: (fields, entry) =>
      createWorkItem(
        fields,
        {
          generateId: () => deps.idGenerator.generate(),
          now: () => deps.clock.now(),
        },
        entry,
      ),
  };
}
