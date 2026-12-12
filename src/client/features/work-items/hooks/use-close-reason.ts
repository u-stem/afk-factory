import { useRouter } from "@tanstack/react-router";
import { startTransition, useCallback, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  type CloseReason,
  recordCloseReason,
} from "@/client/features/work-items/api/work-items-api";
import { connectionFailureMessage } from "@/client/lib/form-errors";

// 断られたとき(409)と、項目か実行がもうないとき(404)の文。状態の操作の文と同じ形にする。
const UNAVAILABLE_MESSAGE = "この項目はいま PR を閉じた理由を記録できません。";

/**
 * PR を閉じた理由を記録する関数と、画面に出す理由を返す。
 *
 * 押したらすぐ、押した理由を選んだ見た目にする。送り終わるのを待たせないため。
 * 続けて押された理由は、押した順に1つずつ送る。サーバーに残るのを、最後に押した理由にするため。
 * 最後に押した理由を送り終えたら、読み直してから、押した理由の見た目を下ろす。
 * 下ろすのは transition にして、読み直しの描画に乗せる。先に下ろすと、前の理由が一瞬戻って見えるため。
 * 断られたか(409)、項目か実行がもうなければ(404)、読み直してからエラーのトーストで知らせる。
 * 通信かサーバーの失敗は、接続の失敗のトーストで知らせ、読み直してから、記録してある理由の見た目に戻す。
 * 読み直すのは、前に押した理由がサーバーに残っていることがあるため。
 * 成功してもトーストは出さない。選んだ見た目が結果であるため。
 *
 * @param itemId 作業項目の ID。
 * @param runId PR を閉じた実行の ID。
 * @param recorded 記録してある理由。まだ選んでいなければ null。
 * @returns 画面に出す理由 `shown`(まだなければ null)と、理由を選ぶ `choose`。
 */
export function useCloseReason(
  itemId: string,
  runId: string,
  recorded: CloseReason | null,
) {
  const router = useRouter();
  const [chosen, setChosen] = useState<CloseReason | null>(null);
  // 送る順の鎖と、最後に押した回の番号。
  const queue = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef(0);

  const choose = useCallback(
    (reason: CloseReason) => {
      latest.current += 1;
      const turn = latest.current;
      setChosen(reason);
      queue.current = queue.current.then(async () => {
        const result = await recordCloseReason(itemId, runId, reason);
        // 断られたときは、トーストの前に読み直す。
        let refreshed = false;
        if (!result.ok) {
          if (result.reason === "conflict" || result.reason === "not_found") {
            await router.invalidate().catch(() => undefined);
            refreshed = true;
            notifyError(UNAVAILABLE_MESSAGE);
          } else {
            notifyError(connectionFailureMessage(result.reason));
          }
        }
        // 後から押した理由があれば、見た目はそちらに任せる。
        if (turn !== latest.current) return;
        // 通信の失敗でも読み直す。前に送った理由がサーバーに残っていることがあり、記録してある理由の見た目を、それに合わせるため。
        if (!refreshed) await router.invalidate().catch(() => undefined);
        if (turn === latest.current) startTransition(() => setChosen(null));
      });
    },
    [itemId, runId, router],
  );

  return { shown: chosen ?? recorded, choose };
}
