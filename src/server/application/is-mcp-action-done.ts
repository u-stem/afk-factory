import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItem } from "@/server/domain/work-item";

/** MCP の入口が、呼び直しを成功にする操作。やり直しは、呼び直しを見分けられないので、入れない。 */
export type RepeatableAction =
  "hold" | "release" | "pause" | "resume" | "cancel" | "uncancel";

export type IsMcpActionDone = (action: RepeatableAction, id: string) => boolean;

/**
 * 断られた操作が、もう済んでいるかを答えるユースケースを作る。MCP の入口だけが使う。
 *
 * MCP のクライアントは、答えを受け取る前に接続が切れると、同じ操作を呼び直すことがある。
 * タスクが、操作の目指す状態にあれば、入口は、断らずに成功を返す。画面と CLI の入口は、この読み替えを受けず、断る。
 * 読むだけで、何も書かない。
 *
 * - `hold` は保留、`release` は着手待ち、`resume` は進行中、`cancel` は中止なら、済んでいる
 * - `pause` は、利用者の一時停止で、「再開」が押されていないときだけ、済んでいる。
 *   ファクトリーが止めた一時停止は、ひとりでに再開しうるためである
 * - `uncancel` は、状態の履歴の最後の行が、中止を元に戻した行なら、済んでいる。
 *   状態だけでは、中止していないタスクと区別できないためである
 * - 確認待ちのタスクの修正の実行を中止すると、タスクは確認待ちへ戻る。呼び直しは、済んだことにしない。
 *   確認待ちのタスクそのものは、中止できないためである
 *
 * @param deps タスクと実行の保存先。
 * @returns 操作の名前とタスクの ID を受けて、済んでいれば true を返す関数。タスクがないか消してあれば false。
 */
export function createIsMcpActionDone(deps: {
  readonly workItems: {
    findById(id: string): Pick<WorkItem, "status"> | undefined;
    lastStatusChange: WorkItemRepository["lastStatusChange"];
  };
  readonly runs: {
    listByWorkItem(
      id: string,
    ): readonly Pick<Run, "pauseReason" | "resumeRequestedAt">[];
  };
}): IsMcpActionDone {
  return (action, id) => {
    const status = deps.workItems.findById(id)?.status;
    if (status === undefined) return false;
    switch (action) {
      case "hold":
        return status === "on_hold";
      case "release":
        return status === "todo";
      case "resume":
        return status === "running";
      case "cancel":
        return status === "canceled";
      case "pause": {
        const [run] = deps.runs.listByWorkItem(id);
        return (
          status === "paused" &&
          run?.pauseReason === "user" &&
          run.resumeRequestedAt === null
        );
      }
      case "uncancel":
        return deps.workItems.lastStatusChange(id)?.reason === "undo_cancel";
    }
  };
}
