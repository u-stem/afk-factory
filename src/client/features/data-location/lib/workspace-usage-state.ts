import type { WorkspaceUsage } from "@/client/features/data-location/lib/data-location-text";

/**
 * 測りの答えが届いたときの、次の様子を決める。
 *
 * ページを離れた後に届いた答えは、捨てる。離れた後の画面は、もう使っていない状態を持つため。
 * 測れなかった答え(`bytes` が null)は、「測れなかった」様子にする。「計測中」には戻さない。
 *
 * @param current 答えが届いたときの様子。
 * @param bytes サーバーの答え。測れなかったときと、読めなかったときは null。
 * @param discarded ページを離れて、待つのをやめたか。
 * @returns 次の様子。
 */
export function settleWorkspaceUsage(
  current: WorkspaceUsage,
  bytes: number | null,
  discarded: boolean,
): WorkspaceUsage {
  return discarded ? current : { kind: "measured", bytes };
}
