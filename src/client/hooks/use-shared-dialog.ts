import { useSyncExternalStore } from "react";

import { createDialogStore } from "@/client/lib/dialog-store";
import { focusOrMainHeading } from "@/client/lib/main-content";

/**
 * どこから呼んでも同じ開閉の状態を見る、ダイアログのフックを作る。
 *
 * 状態は、作ったフックごとに1つだけ持つ。モジュールの最上位で1度だけ呼び、返ったフックを export する。
 *
 * @returns ダイアログの開閉を扱うフック。フックは、開いているか `open` と、開閉を変える `setOpen`、
 *   閉じた後に開く前の要素へフォーカスを戻す `restoreFocus`(開く前の要素がもうなければ、本文の見出しへ移す)、
 *   画面を移ったせいで閉じたときに、戻す先を捨てる `discardFocusReturn`、
 *   ほかのダイアログに場を譲って閉じる `handOff`(閉じ終えても、フォーカスは戻さない)、
 *   開いたまま `setOpen(true)` を呼ばれた回数 `focusRequests` を返す。回数が増えたら、ダイアログは最初の欄へフォーカスを移す(`useFocusOnOpenRequest`)。
 *   返す関数は、どの描画でも同じものである。
 */
export function createSharedDialog() {
  const store = createDialogStore<HTMLElement>();

  const setOpen = (next: boolean) => {
    const active = document.activeElement;
    store.setOpen(next, active instanceof HTMLElement ? active : null);
  };

  const restoreFocus = () => {
    // 場を譲って閉じたときは、フォーカスが開く側のダイアログにある。奪わない。
    if (store.takeHandOff()) return;
    // コマンドパレットから開いたときは、覚えた要素がパレットと一緒に消えている。
    focusOrMainHeading(store.takeReturnTarget());
  };

  return function useSharedDialog() {
    return {
      open: useSyncExternalStore(store.subscribe, store.isOpen),
      setOpen,
      restoreFocus,
      discardFocusReturn: store.discardReturnTarget,
      handOff: store.handOff,
      focusRequests: useSyncExternalStore(store.subscribe, store.focusRequests),
    };
  };
}
