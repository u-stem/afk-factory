import { useEffect } from "react";

import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import {
  changeRequestDraftKey,
  isChangeRequestDraftStale,
} from "@/client/features/work-items/lib/change-request-form";
import { writeStoredDraft } from "@/client/lib/draft-storage";

/**
 * タスクにもう修正依頼を出せないとき(完了と中止)に、残った依頼の下書きを捨てる(`isChangeRequestDraftStale`)。
 *
 * 詳細の画面が、タスクの状態を見るたびに確かめる。ダイアログの部品は、確認待ちでなければ開けないので、ここで捨てる。
 * 子の部品の効果の後に動くので、開いたときに読み戻した下書きの書き直しも、ここで消える。
 *
 * @param itemId タスクの ID。
 * @param status タスクの今の状態。
 */
export function useDropStaleChangeRequestDraft(
  itemId: string,
  status: WorkItemStatus,
): void {
  const stale = isChangeRequestDraftStale(status);
  useEffect(() => {
    if (stale) writeStoredDraft(changeRequestDraftKey(itemId), null);
  }, [stale, itemId]);
}
