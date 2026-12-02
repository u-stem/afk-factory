import { useSyncExternalStore } from "react";

import { movedToAnotherScreen } from "@/client/lib/arrival-focus";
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

// 閉じ終えたときに、フォーカスを戻すか。戻すと決めていても、閉じ終えるまでに別の画面へ移っていれば戻さない。
let restoreOnClose = false;

// 開いたときのパス。閉じ終えたときのパスと比べ、画面を移ったせいで閉じたかを見分ける。
let openedPath = "";

// 描かれている中身の要素。閉じる動きの途中も残り、外れると null になる。
// 開閉の状態ではなく要素そのものを見る。onCloseAutoFocus を呼ばずに外れても(枠ごと外れたときなど)、古い状態が残らないため。
let content: HTMLElement | null = null;

function trackContent(element: HTMLElement | null) {
  content = element;
}

function emit(next: boolean) {
  open = next;
  for (const listener of listeners) listener();
}

/** 開く。開く前にフォーカスのあった要素を覚える。 */
function openPalette() {
  if (open) return;
  // 閉じる動きの途中に開き直したときは、最初に開く前の要素を残す。
  // そのときのフォーカスはパレットの中にあり、閉じ終えると消えてしまうため。
  if (content === null) {
    const active = document.activeElement;
    returnTarget = active instanceof HTMLElement ? active : null;
  }
  openedPath = window.location.pathname;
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
  // 中身が外れてからこれが呼ばれるまでの間に開き直していれば、何もしない。フォーカスは開き直したパレットにある。
  if (open) return;
  const target = returnTarget;
  returnTarget = null;
  // 移った先の画面へは枠が移す。後から戻すと、枠が移した先を上書きしてしまう(画面のコマンドで消して一覧へ移ったときなど)。
  if (movedToAnotherScreen(openedPath, window.location.pathname)) return;
  // 開く前の要素がもうなければ(閉じる途中の引き出しの中にあったときなど)、見出しへ移す。body に落としたままにしないため。
  if (restoreOnClose) focusOrMainHeading(target);
}

/**
 * コマンドパレットの開閉を扱う。どこから呼んでも同じ状態を共有する。
 *
 * 閉じ終えたら、開く前にフォーカスのあった要素へフォーカスを戻す。
 * 閉じ終えるまでに別の画面へ移っていれば戻さない。移った先の画面へは、アプリの枠(`useFocusOnNavigation`)が移す。
 * ほかの部品がフォーカスを受け取るときは(追加のダイアログを開くときなど)、`closeWithoutRestoringFocus` で閉じる。
 *
 * @returns 開いているかと、開閉を変える `setOpen`、反転する `toggle`、
 *   フォーカスを戻さずに閉じる `closeWithoutRestoringFocus`、
 *   パレットの中身の `onCloseAutoFocus` に渡す `returnFocusAfterClose`、
 *   パレットの中身の `ref` に渡す `trackContent`。
 */
export function useCommandPalette() {
  return {
    open: useSyncExternalStore(subscribe, getSnapshot),
    setOpen,
    toggle,
    closeWithoutRestoringFocus,
    returnFocusAfterClose,
    trackContent,
  };
}
