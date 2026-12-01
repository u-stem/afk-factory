import { useSyncExternalStore } from "react";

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

function emit(next: boolean) {
  open = next;
  for (const listener of listeners) listener();
}

// まだ実行されていない、フォーカスを戻す予約。すぐに開き直したら取り消す。
let pendingReturn: number | undefined;

function returnFocus(target: HTMLElement | null) {
  if (target === null) return;
  // ダイアログが外れてフォーカスの囲いが解けるまで待つ。すぐ戻しても囲いに引き戻される。
  pendingReturn = requestAnimationFrame(() => {
    pendingReturn = undefined;
    target.focus({ preventScroll: true });
  });
}

/** 開く。開く前にフォーカスのあった要素を覚える。 */
function openPalette() {
  if (open) return;
  if (pendingReturn !== undefined) cancelAnimationFrame(pendingReturn);
  pendingReturn = undefined;
  const active = document.activeElement;
  returnTarget = active instanceof HTMLElement ? active : null;
  emit(true);
}

/** 閉じて、覚えておいた要素へフォーカスを戻す。 */
function closePalette({ restoreFocus }: { restoreFocus: boolean }) {
  if (!open) return;
  const target = returnTarget;
  returnTarget = null;
  emit(false);
  if (restoreFocus) returnFocus(target);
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

/**
 * コマンドパレットの開閉を扱う。どこから呼んでも同じ状態を共有する。
 *
 * 閉じるときは、開く前にフォーカスのあった要素へフォーカスを戻す。
 * 画面の移動で閉じるときは `closeWithoutRestoringFocus` を使う。移動先の見出しがフォーカスを受け取るため。
 *
 * @returns 開いているかと、開閉を変える `setOpen`、反転する `toggle`、
 *   フォーカスを戻さずに閉じる `closeWithoutRestoringFocus`。
 */
export function useCommandPalette() {
  return {
    open: useSyncExternalStore(subscribe, getSnapshot),
    setOpen,
    toggle,
    closeWithoutRestoringFocus,
  };
}
