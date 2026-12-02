import { useSyncExternalStore } from "react";

import { focusOrMainHeading } from "@/client/lib/main-content";

// サイドバーのボタン、⌘K、パレット自身が同じ開閉の状態を見るよう、モジュールで 1 つだけ持つ。
let open = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return open;
}

// 開く直前にフォーカスのあった要素。パレットには DialogTrigger がなく、閉じたときに Radix が戻す先がないため自分で覚える。
let returnTarget: HTMLElement | null = null;

// 閉じ終えたときに、フォーカスを戻すか。
let restoreOnClose = false;

// 中身が描かれているか。閉じる動きの途中も true のままで、閉じ終えたら false に戻す。
let mounted = false;

function emit(next: boolean) {
  open = next;
  for (const listener of listeners) listener();
}

/** 開く。開く前にフォーカスのあった要素を覚える。 */
function openPalette() {
  if (open) return;
  // 閉じる動きの途中に開き直したときは、最初に開く前の要素を残す。
  // そのときのフォーカスはパレットの中にあり、閉じ終えると消えてしまうため。
  if (!mounted) {
    const active = document.activeElement;
    returnTarget = active instanceof HTMLElement ? active : null;
  }
  mounted = true;
  emit(true);
}

function closePalette({ restoreFocus }: { restoreFocus: boolean }) {
  if (!open) return;
  restoreOnClose = restoreFocus;
  // 戻さないときは、覚えた要素を捨てる。閉じる途中に開き直したときに、古い要素へ戻さないため。
  if (!restoreFocus) returnTarget = null;
  emit(false);
}

function setOpen(next: boolean) {
  if (next) openPalette();
  else closePalette({ restoreFocus: true });
}

function toggle() {
  setOpen(!open);
}

function closeWithoutRestoringFocus() {
  closePalette({ restoreFocus: false });
}

// Radix の onCloseAutoFocus に渡す。中身が外れ、本文の aria-hidden が外れた後に呼ばれる。
// 外れる前に戻すと、読み上げから外れた要素へ移すことになり、フォーカスの囲いにも引き戻される。
function returnFocusAfterClose(event: Event) {
  event.preventDefault();
  mounted = false;
  const target = returnTarget;
  returnTarget = null;
  // 開く前の要素がもうなければ(閉じる途中の引き出しの中にあったときなど)、見出しへ移す。body に落としたままにしないため。
  if (restoreOnClose) focusOrMainHeading(target);
}

/**
 * コマンドパレットの開閉を扱う。どこから呼んでも同じ状態を共有する。
 *
 * 閉じ終えたら、開く前にフォーカスのあった要素へフォーカスを戻す。
 * 画面の移動で閉じるときは `closeWithoutRestoringFocus` を使う。移動先の画面へは枠がフォーカスを移すため。
 *
 * @returns 開いているかと、開閉を変える `setOpen`、反転する `toggle`、
 *   フォーカスを戻さずに閉じる `closeWithoutRestoringFocus`、
 *   パレットの中身の `onCloseAutoFocus` に渡す `returnFocusAfterClose`。
 */
export function useCommandPalette() {
  return {
    open: useSyncExternalStore(subscribe, getSnapshot),
    setOpen,
    toggle,
    closeWithoutRestoringFocus,
    returnFocusAfterClose,
  };
}
