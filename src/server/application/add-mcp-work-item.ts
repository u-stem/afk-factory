import type { AddWorkItem } from "@/server/application/add-work-item";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  type InitialWorkItemStatus,
  type WorkItem,
} from "@/server/domain/work-item";

/** MCP の入口から足した、終わっていないタスクが上限に達していて、足さなかったこと。 */
type OpenItemLimitReached = {
  readonly ok: false;
  readonly reason: "too_many_open_items";
  /** 上限の数。 */
  readonly limit: number;
};

/** 足したタスク。番号と状態は、呼んだ側が、読み直さずに次の操作に使う。 */
type AddedItem = Pick<WorkItem, "id" | "number" | "status">;

export type AddMcpWorkItem = (
  input: Parameters<AddWorkItem>[0],
  status: InitialWorkItemStatus,
) =>
  | { readonly ok: true; readonly value: AddedItem }
  | Extract<ReturnType<AddWorkItem>, { readonly ok: false }>
  | OpenItemLimitReached;

/**
 * MCP の入口からタスクを足すユースケースを作る。
 *
 * 入口を `mcp` に決め、MCP の入口から足した、終わっていないタスクが上限(設定の `mcpOpenItemLimit`)に達していたら、足さない。
 * 上限を読んで、数えてから足すまでの間に await を挟まない。保存先の `bun:sqlite` は同期で、サーバーは1つのプロセスなので、
 * 同時の呼び出しも1つずつ順に通り、数えた後に別の呼び出しが足すことはない。上限を超えて足せない。
 * 画面の入口は、この上限を受けない。
 *
 * @param deps 足すユースケースと、上限を読む設定の保存先と、終わっていないタスクを数え、足したタスクを読む保存先。
 * @returns 足したら ID と番号と状態を、決まりに合わなければ理由を、上限に達していたら `too_many_open_items` と上限を返す関数。
 *   足したタスクが読めなければ、例外を投げる。
 */
export function createAddMcpWorkItem(deps: {
  readonly add: AddWorkItem;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly workItems: Pick<WorkItemRepository, "countUnfinishedBySource"> & {
    findById(id: string): Pick<WorkItem, "number" | "status"> | undefined;
  };
}): AddMcpWorkItem {
  return (input, status) => {
    const limit = deps.settings.get().mcpOpenItemLimit;
    if (deps.workItems.countUnfinishedBySource("mcp") >= limit) {
      return {
        ok: false,
        reason: "too_many_open_items",
        limit,
      };
    }
    const added = deps.add(input, { source: "mcp", status });
    if (!added.ok) return added;
    const { id } = added.value;
    // 番号は保存先が振るので、読み直して知る。足してから読むまでに await を挟まないので、状態は足したときのままである。
    const item = deps.workItems.findById(id);
    if (item === undefined) {
      throw new Error(`The added work item ${id} cannot be read`);
    }
    return {
      ok: true,
      value: { id, number: item.number, status: item.status },
    };
  };
}
