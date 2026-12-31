import { useEffect } from "react";

import {
  inputNoteDraftKey,
  isInputNoteDraftStale,
} from "@/client/features/work-items/lib/input-request";
import { inputAnswersDraftKey } from "@/client/features/work-items/lib/question-answers";

/**
 * タスクがもう入力を待っていないときと、別の止まりに書いた補足の下書きを捨てる(`isInputNoteDraftStale`)。答えの下書きも、待っていなければ捨てる。
 *
 * 詳細の画面が、タスクの状態を見るたびに確かめる。カードは、入力を待っている間しか開けないので、ここで捨てる。
 * 子の部品の効果の後に動くので、開いたときに読み戻した下書きの書き直しも、ここで消える。
 * ただし、開いている間に止まりが替わったときは、カードが新しい止まりの下書きとして書き直すので、残る。
 *
 * @param itemId タスクの ID。
 * @param stopId 今、入力を待っている止まりの ID。待っていなければ null。
 */
export function useDropStaleInputNoteDraft(
  itemId: string,
  stopId: string | null,
): void {
  useEffect(() => {
    try {
      const key = inputNoteDraftKey(itemId);
      if (isInputNoteDraftStale(localStorage.getItem(key), stopId)) {
        localStorage.removeItem(key);
      }
      // 「決めること」への答えの下書きは、別の止まりのものなら使われず、次の答えで上書きされる。待っていないときだけ捨てる。
      if (stopId === null) {
        localStorage.removeItem(inputAnswersDraftKey(itemId));
      }
    } catch {
      // 保存が使えないときは、捨てる下書きもない。
    }
  }, [itemId, stopId]);
}
