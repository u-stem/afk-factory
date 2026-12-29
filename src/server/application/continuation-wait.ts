import type { FactoryStop } from "@/server/application/factory-stops";
import {
  isAccessBlocked,
  type StartBlocks,
} from "@/server/application/start-blocks";
import type { WorkItemStatus } from "@/server/domain/work-item";

// ファクトリー全体の理由ごとの、続きを待つタスクに言うもの。言わない理由は null。
// 枠を待つだけの `busy` は、いつもの待ちなので言わない。`auto_run_off` と `usage_threshold` は、人が頼んだ続きを止めない。
// 理由を足したときの漏れは、型が断る。
const WAIT_OF_STOP = {
  usage_limited: "usage_limited",
  held: "held",
  update_pending: "update_pending",
  busy: null,
  auto_run_off: null,
  usage_threshold: null,
} as const satisfies Record<FactoryStop, FactoryStop | null>;

/**
 * 答えた後の入力待ちか、「再開」か承認の後の一時停止の、続きを止めているファクトリー全体の理由。
 *
 * - `usage_limited`: 利用の上限に達していて、解除を待っている
 * - `held`: 更新の準備などのために、着手を止めている
 * - `update_pending`: 新しいバージョンへの更新を待っていて、新しい作業を始めない
 */
export type ContinuationWait = NonNullable<
  (typeof WAIT_OF_STOP)[keyof typeof WAIT_OF_STOP]
>;

/**
 * 続きを待っているタスクの、続きを止めているファクトリー全体の理由を決める。
 *
 * 一覧(`list-work-items.ts`)と詳細(`get-work-item.ts`)が、この1つの関数を使う。
 * 理由は `factoryStopsOf` の答えだけから決める。着手の確かめは、答えた後の続きと再開を人が頼んだ作業として扱うので、同じ扱いで聞く。
 * 続きを待っていないタスクでは、理由を読まない。
 *
 * @param item タスクの状態と、開いた止まりの状態(入力待ちでなければ null)と、最新の実行。
 * @param factoryStops 新しい作業を始めない、ファクトリー全体の理由(`factoryStopsOf`)。引数は、人が頼んだ作業か。
 * @returns 止めている理由。枠を待つだけのときと、続きを待っていないときは null。
 */
export function continuationWaitOf(
  item: {
    readonly status: WorkItemStatus;
    readonly inputState: "unanswered" | "queued" | null;
    readonly run: { readonly resumeRequestedAt: Date | null } | null;
  },
  factoryStops: (humanWork: boolean) => readonly FactoryStop[],
): ContinuationWait | null {
  const waiting =
    (item.status === "awaiting_input" && item.inputState === "queued") ||
    (item.status === "paused" &&
      item.run !== null &&
      item.run.resumeRequestedAt !== null);
  if (!waiting) return null;
  for (const stop of factoryStops(true)) {
    const wait = WAIT_OF_STOP[stop];
    if (wait !== null) return wait;
  }
  return null;
}

/**
 * 続きを待つタスクの、着手できない理由を決めるときに読む印を返す。
 *
 * 出す理由は、待ちの印が先なので、ほかの実行との重なりが、リポジトリを使えない印を隠す(`StartBlocks.reasonOf`)。
 * 画面と CLI は、`continuationWait` があると、重なりの代わりに、いつ始まるかを言う。
 * 人が直すまで始まらないタスクで、そう言わないよう、ファクトリー全体の理由がある間は、リポジトリを使えない印を先に返す。
 *
 * @param blocks 着手できない印の置き場。
 * @param wait 続きを止めているファクトリー全体の理由(`continuationWaitOf`)。
 * @returns `resolveWorkItemStart` に渡す印の読み。理由がなければ、元の置き場のまま。
 */
export function continuationBlocksOf(
  blocks: Pick<StartBlocks, "get" | "reasonOf">,
  wait: ContinuationWait | null,
): Pick<StartBlocks, "get" | "reasonOf"> {
  if (wait === null) return blocks;
  return {
    get: blocks.get,
    reasonOf: (workItemId) => {
      const check = blocks.get(workItemId);
      return isAccessBlocked(check)
        ? check?.reason
        : blocks.reasonOf(workItemId);
    },
  };
}
