import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import type { IssueClosureStore } from "@/server/application/ports/issue-closure-store";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { validateInputNote } from "@/server/domain/input-request";
import type { WorkItem } from "@/server/domain/work-item";

/**
 * MCP の入口が、呼び直しを成功にする操作。やり直しは、呼び直しを見分けられないので、入れない。
 *
 * 読んだものを指す操作(確認、続ける、変更不要で完了)は、渡した値も持つ。違う値の呼び直しは、その値が効いたと思わせないために、成功にしない。
 */
export type RepeatableAction =
  | "hold"
  | "release"
  | "pause"
  | "resume"
  | "cancel"
  | "uncancel"
  | { readonly kind: "confirm"; readonly runId: string }
  | {
      readonly kind: "continue";
      readonly inputRequestId: string;
      readonly note: string;
    }
  | {
      readonly kind: "complete_without_change";
      readonly inputRequestId: string;
      readonly closeIssue: boolean;
    };

export type IsMcpActionDone = (action: RepeatableAction, id: string) => boolean;

type IsMcpActionDoneDeps = {
  readonly workItems: {
    findById(id: string): Pick<WorkItem, "status" | "source"> | undefined;
    lastStatusChange: WorkItemRepository["lastStatusChange"];
  };
  readonly runs: {
    listByWorkItem(
      id: string,
    ): readonly Pick<Run, "pauseReason" | "resumeRequestedAt">[];
  };
  readonly inputRequests: Pick<InputRequestRepository, "listByWorkItem">;
  readonly closures: Pick<IssueClosureStore, "findByWorkItem">;
};

// 読んだものを指す操作が、同じ値で済んでいるか。
function isJudgementDone(
  deps: IsMcpActionDoneDeps,
  item: Pick<WorkItem, "status" | "source">,
  id: string,
  action: Exclude<RepeatableAction, string>,
): boolean {
  if (action.kind === "continue") return isContinued(deps, item, id, action);
  if (item.status !== "done") return false;
  const last = deps.workItems.lastStatusChange(id);
  if (action.kind === "confirm") {
    return last?.reason === "confirmed" && last.runId === action.runId;
  }
  const stop = deps.inputRequests
    .listByWorkItem(id)
    .find((one) => one.id === action.inputRequestId);
  if (last?.reason !== "no_change_needed" || last.runId !== stop?.runId) {
    return false;
  }
  return (
    item.source !== "github_issue" ||
    (deps.closures.findByWorkItem(id) !== undefined) === action.closeIssue
  );
}

// 指した止まりに、同じ補足で答えてあるか。補足がもう届かないときは、済んだことにしない。
// やり直しで閉じた止まり、より新しい止まりがあるとき、着手待ちに戻ったタスクが当たる。
function isContinued(
  deps: IsMcpActionDoneDeps,
  { status }: Pick<WorkItem, "status">,
  id: string,
  action: { readonly inputRequestId: string; readonly note: string },
): boolean {
  // 止まりは、新しい順に並ぶ。
  const [stop] = deps.inputRequests.listByWorkItem(id);
  const note = validateInputNote(action.note);
  return (
    status !== "todo" &&
    stop?.id === action.inputRequestId &&
    stop.answeredAt !== null &&
    stop.closedAt === null &&
    note.ok &&
    stop.note === note.value
  );
}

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
 * - 確認は、タスクが完了で、履歴の最後の行が、同じ実行の確認の行なら、済んでいる
 * - 続けるは、指した止まりがいちばん新しく、答え済みで、閉じておらず、残した補足が、渡した補足を整えた値と同じなら、済んでいる。
 *   タスクが着手待ちに戻っていれば、補足は届かないので、済んでいない
 * - 変更不要で完了は、履歴の最後の行が、指した止まりの実行を変更不要で完了にした行で、元の Issue を閉じるかの選びが同じなら、済んでいる。
 *   Issue から足したタスクでなければ、選びは問わない
 * - 確認待ちのタスクの修正の実行を中止すると、タスクは確認待ちへ戻る。呼び直しは、済んだことにしない。
 *   確認待ちのタスクそのものは、中止できないためである
 *
 * @param deps タスクと実行と入力待ちの止まりと、Issue を閉じる予定の保存先。
 * @returns 操作の名前とタスクの ID を受けて、済んでいれば true を返す関数。タスクがないか消してあれば false。
 */
export function createIsMcpActionDone(
  deps: IsMcpActionDoneDeps,
): IsMcpActionDone {
  return (action, id) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return false;
    if (typeof action !== "string")
      return isJudgementDone(deps, item, id, action);
    const { status } = item;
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
