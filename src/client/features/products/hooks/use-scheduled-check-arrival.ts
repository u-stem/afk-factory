import { useCallback, useEffect, useRef, useState } from "react";

import type { ProductScheduledCheckRow } from "@/client/features/products/api/products-api";
import { findScheduledCheckGroup } from "@/client/features/products/lib/scheduled-check-focus";
import { scheduledCheckKey } from "@/client/features/products/lib/scheduled-check-form";
import { findScheduledCheck } from "@/client/features/products/lib/scheduled-check-list";
import { findMainHeading } from "@/client/lib/main-content";
import type { ScheduledCheckTarget } from "@/client/lib/scheduled-checks-path";
import { whenShownToScreenReaders } from "@/client/lib/screen-reader-wait";

/**
 * 開いている行を覚え、通知などが指す行へ着いたときに、その行を開いてフォーカスを移す。
 *
 * 開いた行は、画面が鍵で覚える。行が別のまとまりへ移っても、開いたままにするため。
 * ほかの画面から移ってきたときは、枠がフォーカスを移すので、行に印を付ける(`arrivalKey`、use-focus-on-navigation.ts)。
 * もうこの画面にいるときと、直接開いたときは、パスが変わらず、枠が動かないので、自分でも移す。移す先は同じ要素である。
 * 着いたら `onArrived` を呼び、URL の問い合わせを消させる。同じ通知をもう1回押しても、問い合わせの変化で気づけるようにするため。
 * 指す行がもうなければ、一覧はそのままにして、見出しへ移す。
 *
 * @param rows 画面に並べる行。
 * @param target 着いたときに指す確認。指さなければ undefined。
 * @param onArrived 着いたときに呼ぶ関数。
 * @returns 行が開いているか `isOpen`、開閉する `toggle`、着いたときにフォーカスを受ける行の鍵 `arrivalKey`(なければ undefined)、
 *   ある確認を指してこの画面へ移ってきたか `pointed`(その行がもうなくても true)。
 */
export function useScheduledCheckArrival(
  rows: readonly ProductScheduledCheckRow[],
  target: ScheduledCheckTarget | undefined,
  onArrived: () => void,
) {
  const keyOf = () => {
    const row = target && findScheduledCheck(rows, target);
    return row && scheduledCheckKey(row);
  };
  // 印は、最初の描画から付ける。枠が、移った直後に探すため。
  const [arrivalKey, setArrivalKey] = useState(keyOf);
  // 着くと `target` は消えるので、移ってきたときの値を覚える。
  const [pointed] = useState(target !== undefined);
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(
    () => new Set(arrivalKey === undefined ? [] : [arrivalKey]),
  );
  const stopWaiting = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (target === undefined) return;
    const key = keyOf();
    setArrivalKey(key);
    if (key !== undefined) setOpenKeys((keys) => new Set([...keys, key]));
    stopWaiting.current();
    // 開いた行が描かれ、ルーターがスクロールの位置を戻した後に移す。
    const frame = requestAnimationFrame(() => {
      const element =
        key === undefined ? findMainHeading() : findScheduledCheckGroup(key);
      if (element === null) return;
      stopWaiting.current = whenShownToScreenReaders(element, () =>
        element.focus(),
      );
    });
    stopWaiting.current = () => cancelAnimationFrame(frame);
    onArrived();
    // 着いたときの行だけを見る。後の読み直しで行が替わっても、フォーカスを動かさない。
  }, [target?.productId, target?.repository, target?.name]);

  const toggle = useCallback((key: string) => {
    setOpenKeys((keys) => {
      const next = new Set(keys);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);

  return {
    isOpen: (key: string) => openKeys.has(key),
    toggle,
    arrivalKey,
    pointed,
  };
}
