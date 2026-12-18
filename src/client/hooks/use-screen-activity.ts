import { useCallback, useEffect, useRef, useState } from "react";

import { ACTIVITY_EVENTS } from "@/client/lib/notification-activity";
import {
  ARRIVAL_WINDOW_MS,
  type ReloadState,
} from "@/client/lib/outdated-screen";
import {
  createChangedControlTracker,
  isSelecting,
  isTextEntry,
  overlayOpen,
  toggleControls,
} from "@/client/lib/screen-busy";

/** 人が画面を使っている様子。古い画面が、自分で読み込み直してよいかの材料。 */
export type ScreenActivity = Pick<
  ReloadState,
  | "hidden"
  | "justArrived"
  | "overlayOpen"
  | "editing"
  | "selecting"
  | "dirty"
  | "idleMs"
>;

/**
 * 人が画面を使っている様子を見張り、今の様子を返す関数を返す。アプリの枠に1つだけ置く。
 *
 * 見張りは、画面を開いたときから始める。古いと分かる前に打った文字や、切り替えた選択も、数えるため。
 * 人が触ったとみなす入力は、通知が使うもの(`ACTIVITY_EVENTS`)と同じにする。
 * 様子は、呼んだときの DOM から読む。描き直しは起こさない。
 * 隠れていたタブが見える状態に戻ったことは、人が触ったことに数え、「戻った直後」として覚える。
 * スクリプトが起こした `visibilitychange`(撮影の操作など)は、戻ったことに数えない。
 *
 * @returns 今の様子を読む関数。向きは変わらないので、依存に入れてよい。
 */
export function useScreenActivity(): () => ScreenActivity {
  const lastInteractionAt = useRef(0);
  const arrivedAt = useRef<number | null>(null);
  const [changes] = useState(createChangedControlTracker);

  useEffect(() => {
    lastInteractionAt.current = Date.now();
    let wasHidden = document.visibilityState === "hidden";
    const touched = () => {
      lastInteractionAt.current = Date.now();
    };
    // 人が触る直前に、オンとオフを持つ部品の、触る前の状態を覚える。ポインターの押下の後と、フォーカスが入る前は、変わっていない。
    const registerToggles = () => {
      changes.registerToggles(toggleControls(document));
    };
    // 人が打った欄だけを覚える。信頼できない入力(スクリプトが起こしたもの)は、人の入力ではない。
    const typed = (event: Event) => {
      const target = event.target;
      if (
        event.isTrusted &&
        (target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement) &&
        isTextEntry(target)
      ) {
        changes.noteTyped(target);
      }
    };
    const onVisibilityChange = (event: Event) => {
      const visible = document.visibilityState === "visible";
      if (visible) {
        touched();
        if (event.isTrusted && wasHidden) arrivedAt.current = Date.now();
      }
      wasHidden = !visible;
    };
    for (const name of ACTIVITY_EVENTS) {
      document.addEventListener(name, touched, {
        capture: true,
        passive: true,
      });
    }
    document.addEventListener("pointerdown", registerToggles, true);
    document.addEventListener("focusin", registerToggles, true);
    document.addEventListener("input", typed, true);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      for (const name of ACTIVITY_EVENTS) {
        document.removeEventListener(name, touched, true);
      }
      document.removeEventListener("pointerdown", registerToggles, true);
      document.removeEventListener("focusin", registerToggles, true);
      document.removeEventListener("input", typed, true);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [changes]);

  return useCallback(() => {
    const now = Date.now();
    return {
      hidden: document.visibilityState === "hidden",
      justArrived:
        arrivedAt.current !== null &&
        now - arrivedAt.current < ARRIVAL_WINDOW_MS,
      overlayOpen: overlayOpen(document),
      editing: isTextEntry(document.activeElement),
      selecting: isSelecting(document.getSelection()),
      dirty: changes.hasUnsavedChanges(),
      idleMs: now - lastInteractionAt.current,
    };
  }, [changes]);
}
