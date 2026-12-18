import { useCallback, useEffect, useRef, useState } from "react";

import type { ReloadState } from "@/client/lib/outdated-screen";
import {
  createTypedFieldTracker,
  isTextEntry,
  overlayOpen,
} from "@/client/lib/screen-busy";

/** 人が画面を使っている様子。古い画面が、自分で読み込み直してよいかの材料。 */
export type ScreenActivity = Pick<
  ReloadState,
  "hidden" | "overlayOpen" | "editing" | "dirty" | "idleMs"
>;

// 人が触ったとみなす入力。ポインターの動きも含める。マウスを動かしながら読んでいる人の画面を、替えないため。
const INTERACTION_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel"];

/**
 * 人が画面を使っている様子を見張り、今の様子を返す関数を返す。アプリの枠に1つだけ置く。
 *
 * 見張りは、画面を開いたときから始める。古いと分かる前に打った文字も、数えるため。
 * 様子は、呼んだときの DOM から読む。描き直しは起こさない。
 * タブが見える状態に戻ったことも、人が触ったことに数える。戻った直後に、画面が替わらないようにするため。
 *
 * @returns 今の様子を読む関数。向きは変わらないので、依存に入れてよい。
 */
export function useScreenActivity(): () => ScreenActivity {
  const lastInteractionAt = useRef(0);
  const [typedFields] = useState(createTypedFieldTracker);

  useEffect(() => {
    lastInteractionAt.current = Date.now();
    const touched = () => {
      lastInteractionAt.current = Date.now();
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
        typedFields.noteTyped(target);
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") touched();
    };
    for (const name of INTERACTION_EVENTS) {
      document.addEventListener(name, touched, {
        capture: true,
        passive: true,
      });
    }
    document.addEventListener("input", typed, true);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      for (const name of INTERACTION_EVENTS) {
        document.removeEventListener(name, touched, true);
      }
      document.removeEventListener("input", typed, true);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [typedFields]);

  return useCallback(
    () => ({
      hidden: document.visibilityState === "hidden",
      overlayOpen: overlayOpen(document),
      editing: isTextEntry(document.activeElement),
      dirty: typedFields.hasUnsavedText(),
      idleMs: Date.now() - lastInteractionAt.current,
    }),
    [typedFields],
  );
}
