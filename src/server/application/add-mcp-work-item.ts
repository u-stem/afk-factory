import type { AddWorkItem } from "@/server/application/add-work-item";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  type InitialWorkItemStatus,
  MCP_OPEN_ITEM_LIMIT,
} from "@/server/domain/work-item";

/** MCP の入口から足した、終わっていない項目が上限に達していて、足さなかったこと。 */
type OpenItemLimitReached = {
  readonly ok: false;
  readonly reason: "too_many_open_items";
  /** 上限の数。 */
  readonly limit: number;
};

export type AddMcpWorkItem = (
  input: Parameters<AddWorkItem>[0],
  status: InitialWorkItemStatus,
) => ReturnType<AddWorkItem> | OpenItemLimitReached;

/**
 * MCP の入口から作業項目を足すユースケースを作る。
 *
 * 入口を `mcp` に決め、MCP の入口から足した、終わっていない項目が `MCP_OPEN_ITEM_LIMIT` に達していたら、足さない。
 * 数えてから足すまでの間に await を挟まない。保存先の `bun:sqlite` は同期で、サーバーは1つのプロセスなので、
 * 同時の呼び出しも1つずつ順に通り、数えた後に別の呼び出しが足すことはない。上限を超えて足せない。
 * 画面の入口は、この上限を受けない。
 *
 * @param deps 足すユースケースと、終わっていない項目を数える保存先。
 * @returns 足したら ID を、決まりに合わなければ理由を、上限に達していたら `too_many_open_items` と上限を返す関数。
 */
export function createAddMcpWorkItem(deps: {
  readonly add: AddWorkItem;
  readonly workItems: Pick<WorkItemRepository, "countUnfinishedBySource">;
}): AddMcpWorkItem {
  return (input, status) => {
    if (deps.workItems.countUnfinishedBySource("mcp") >= MCP_OPEN_ITEM_LIMIT) {
      return {
        ok: false,
        reason: "too_many_open_items",
        limit: MCP_OPEN_ITEM_LIMIT,
      };
    }
    return deps.add(input, { source: "mcp", status });
  };
}
