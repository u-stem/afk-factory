import { useEffect, useState, useSyncExternalStore } from "react";

import {
  createDialogGroup,
  createDialogStore,
} from "@/client/lib/dialog-store";
import { focusOrMainHeading } from "@/client/lib/main-content";

type DialogStore = ReturnType<typeof createDialogStore<HTMLElement>>;

// `createSharedDialog` と `useScreenDialog` で作るダイアログの組。開くときに、ほかの開いているダイアログに場を譲らせる。
// コマンドパレットから開くと、開いているダイアログの上に重なり、背景の暗幕が二重になるため。
// パレット自身は組に入れない。パレットは、開いているダイアログの上に重ねて開くため。
const dialogs = createDialogGroup();

// 閉じ終えたときに、開く前の要素へフォーカスを戻す。戻せないときは、`fallback`(なければ本文の見出し)へ移す。
function returnFocus(store: DialogStore, fallback?: () => void) {
  // 場を譲って閉じたときは、フォーカスが開く側のダイアログにある。奪わない。
  if (store.takeHandOff()) return;
  // コマンドパレットから開いたときは、覚えた要素がパレットと一緒に消えている。
  focusOrMainHeading(store.takeReturnTarget(), fallback);
}

// ストアを、DOM のフォーカスと結ぶ。返す関数は、ストアごとに1度だけ作り、どの描画でも同じものにする。
function bindToFocus(store: DialogStore) {
  return {
    setOpen: (next: boolean) => {
      if (next) dialogs.handOffOthers(store);
      const active = document.activeElement;
      store.setOpen(next, active instanceof HTMLElement ? active : null);
    },
    restoreFocus: () => returnFocus(store),
    restoreFocusOr: (fallback: (() => void) | undefined) =>
      returnFocus(store, fallback),
    discardFocusReturn: store.discardReturnTarget,
  };
}

// ストアの状態を読み、結んだ関数と一緒に返す。
function useDialog(store: DialogStore, bound: ReturnType<typeof bindToFocus>) {
  return {
    open: useSyncExternalStore(store.subscribe, store.isOpen),
    ...bound,
    focusRequests: useSyncExternalStore(store.subscribe, store.focusRequests),
  };
}

/**
 * どこから呼んでも同じ開閉の状態を見る、ダイアログのフックを作る。
 *
 * 状態は、作ったフックごとに1つだけ持つ。モジュールの最上位で1度だけ呼び、返ったフックを export する。
 * 開くときは、ほかの開いているダイアログ(`useScreenDialog` のものも含む)を先に閉じる。
 * 閉じるほうは、閉じ終えてもフォーカスを戻さない。フォーカスは、開く側のダイアログのものであるため。
 *
 * @returns ダイアログの開閉を扱うフック。フックは、開いているか `open` と、開閉を変える `setOpen`、
 *   閉じた後に開く前の要素へフォーカスを戻す `restoreFocus`(開く前の要素がもうなければ、本文の見出しへ移す。
 *   ほかのダイアログに場を譲って閉じたときは、戻さない)、
 *   戻せないときの移し先を指す `restoreFocusOr`(本文の見出しの代わりに、渡した関数を呼ぶ。渡さなければ `restoreFocus` と同じ)、
 *   画面を移ったせいで閉じたときに、戻す先を捨てる `discardFocusReturn`、
 *   開いたまま `setOpen(true)` を呼ばれた回数 `focusRequests` を返す。回数が増えたら、ダイアログは最初の欄へフォーカスを移す(`useFocusOnOpenRequest`)。
 *   返す関数は、どの描画でも同じものである。
 */
export function createSharedDialog() {
  const store = createDialogStore<HTMLElement>();
  // モジュールの最上位で作るので、組から抜けない。
  dialogs.join(store);
  const bound = bindToFocus(store);
  return function useSharedDialog() {
    return useDialog(store, bound);
  };
}

/**
 * 画面が持つダイアログの開閉を扱う。状態は呼んだ部品ごとに持ち、部品が外れると一緒に消える。
 *
 * 開閉とフォーカスの決まりは、`createSharedDialog` のフックと同じ。
 * 閉じたら開く前の要素へフォーカスを戻し、その要素がもうなければ(コマンドパレットから開いたときなど)、本文の見出しへ移す。
 * 開くときは、ほかの開いているダイアログを先に閉じる。
 * 部品が外れるまでは、ほかのダイアログが開くときに、このダイアログも場を譲る。
 *
 * @returns `createSharedDialog` が作るフックと同じ値。返す関数は、どの描画でも同じものである。
 */
export function useScreenDialog() {
  const [store] = useState(() => createDialogStore<HTMLElement>());
  const [bound] = useState(() => bindToFocus(store));
  useEffect(() => dialogs.join(store), [store]);
  return useDialog(store, bound);
}
