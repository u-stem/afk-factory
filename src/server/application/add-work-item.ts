import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import type { Result } from "@/server/domain/validation";
import type {
  InitialWorkItemStatus,
  WorkItemSource,
} from "@/server/domain/work-item";

type AddWorkItemInput = {
  readonly title: string;
  readonly kind: string;
  readonly description: string;
  /** null なら未定。 */
  readonly productId: string | null;
  /** 選んだリポジトリの正式な表記。null なら選んでいない。 */
  readonly repository: string | null;
  /** 原因の項目の ID。省くか null なら、結ばない。種別が不具合のときだけ結べる。 */
  readonly causedBy?: string | null | undefined;
  /** パターン。省くか null なら、種別の既定のパターンを使う。選べるのは、種別が選べるパターンだけ。 */
  readonly pattern?: string | null | undefined;
};

/**
 * 追加する入口と、作った直後の状態。入口が決めて渡す。リクエストの本文からは受け取らない。
 *
 * `status` を省くと待機中にする。
 */
type AddWorkItemEntry = {
  readonly source: WorkItemSource;
  readonly status?: InitialWorkItemStatus;
};

export type AddWorkItem = (
  input: AddWorkItemInput,
  entry: AddWorkItemEntry,
) => Result<{ readonly id: string }>;

/**
 * 作業項目を追加するユースケースを作る。
 *
 * 返す関数は、値の形（文字列か、配列か）を呼び出し側が検査済みであるとする。
 * ここで検査するのは、値が決まりに合うかどうかと、入口がパターンを選べるか(MCP の入口は選べない)だけである。
 *
 * @param deps 保存先、プロダクトの保存先、時刻と ID の ports。プロダクトの保存先は、送られたプロダクトが生きているかと、リポジトリがそのプロダクトにあるかを確かめるのに使う。保存先は、原因の項目を引くのにも使う。
 * @returns 値が決まりに合えば、入口と状態を付けて保存し、ID を返す。合わなければ理由をすべて返す関数。
 */
export function createAddWorkItem(deps: {
  readonly repository: WorkItemRepository;
  readonly products: Pick<ProductRepository, "findById">;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}): AddWorkItem {
  const assembler = createWorkItemAssembler(deps);
  return (input, entry) => {
    // MCP の入口は、パターンを選べない(docs/development/entries.md)。入口が入力に載せなくても、ここでも断る。
    // 「設計から始める」「要件から始める」を選ぶと、設計や要件の費用と時間がかかるので、エージェントが自分で決められないようにするため。
    if (entry.source === "mcp" && input.pattern !== undefined) {
      return { ok: false, errors: [{ field: "pattern", code: "locked" }] };
    }
    // 決まりに合うと分かってから、ID と時刻を使う。合わない入力で ID を使い切らないため。
    // bun:sqlite は同期で、このユースケースも同期で走る。確かめてから書くまでに、プロダクトは消されない。
    const fields = assembler.validate(input);
    if (!fields.ok) return fields;

    // 保留で作るのは、作ってから保留にする間に、自動の着手が始めないようにするため。
    const item = assembler.assemble(fields.value, {
      source: entry.source,
      status: entry.status ?? "todo",
    });
    deps.repository.add(item);
    return { ok: true, value: { id: item.id } };
  };
}
