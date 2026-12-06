import type { Run } from "@/server/application/ports/run-repository";

/**
 * サーバーが止まった間に作業項目が別の状態へ移り、再開できなくなった実行の、失敗の詳細。
 * 起動時に、止まった実行を一時停止にできないとき(`pause-interrupted-runs.ts`)が書く。
 */
export const INTERRUPTED_RUN_DETAIL =
  "the factory stopped during the run, and the work item had already moved on";

/**
 * 着手の直前に作業項目が変わり、実行を始められなかったときの、失敗の詳細。
 * 実行を足した後で状態を移せなかったとき(`start-next-work-item.ts`)が書く。
 */
export const CHANGED_BEFORE_START_DETAIL = "the work item changed before start";

/**
 * 実行が、エージェントの失敗ではなく、ファクトリーの都合で打ち切られた失敗かを答える。
 *
 * どちらも、失敗の種類は `agent_error` で、決まった詳細を持つ。ほかの失敗は、詳細が違う。
 * 保存の形を変えずに見分けるため、詳細の文で見分ける。詳細の文を書く側と、ここが、同じ定数を使う。
 * 人の出番の「同じ失敗の繰り返し」から除く。サーバーを起こし直しただけで、同じ失敗が続いたことにしないため。
 *
 * @param run 実行。
 */
export function isAbortedRun(
  run: Pick<Run, "result" | "failureKind" | "failureDetail">,
): boolean {
  return (
    run.result === "failed" &&
    run.failureKind === "agent_error" &&
    (run.failureDetail === INTERRUPTED_RUN_DETAIL ||
      run.failureDetail === CHANGED_BEFORE_START_DETAIL)
  );
}
