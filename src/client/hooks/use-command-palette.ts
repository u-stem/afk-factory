import { useSyncExternalStore } from "react";

import { focusOrMainHeading } from "@/client/lib/main-content";
import { decidePaletteCloseFocus } from "@/client/lib/palette-focus";

// サイドバーのボタン、⌘K、パレット自身が同じ開閉の状態を見るよう、モジュールで1つだけ持つ。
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

// 選んだコマンドのうち、まだ終わっていないもの。終わるまで、閉じた後のフォーカスを決めずに待つ。
let runningCommand: Promise<void> | undefined;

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

// パレットの上に重なるもの(離席の幕)が、後でフォーカスを戻す先として受け取る。
// 覚えた要素は、開いてから、閉じ終えてフォーカスを戻すまで残る。中身が外れてから戻すまでの間も含む。
// この間にフォーカスのある要素は、パレットの中か body で、戻す先にならない。
function getReturnTarget(): HTMLElement | null {
  return returnTarget;
}

function closeAndRun(command: () => Promise<void> | void) {
  closePalette({ restoreFocus: true });
  const result = command();
  if (!(result instanceof Promise)) return;
  runningCommand = result;
  const settle = () => {
    if (runningCommand === result) runningCommand = undefined;
  };
  // 失敗したときも、ここで受け止める。未処理の拒否として出さないため。
  void result.then(settle, settle);
}

// Radix の onCloseAutoFocus に渡す。中身が外れ、本文の aria-hidden が外れた後に呼ばれる。
// 外れる前に戻すと、読み上げから外れた要素へ移すことになり、フォーカスの囲いにも引き戻される。
function returnFocusAfterClose(event: Event) {
  event.preventDefault();
  // 中身が外れてからこれが呼ばれるまでの間に開き直していれば、何もしない。
  // 覚えた要素は、開き直したパレットのものになっているので、捨てない。
  if (open) return;
  const target = returnTarget;
  returnTarget = null;
  settleFocus(target, restoreOnClose, openedPath);
}

// 閉じた後のフォーカスを決める。コマンドが動いていれば、終わってから決め直す。
// 戻すかと開いたときのパスは、閉じたときの値で決める。待つ間に開き直して閉じると、モジュールの値が変わるため。
function settleFocus(
  target: HTMLElement | null,
  restoreRequested: boolean,
  from: string,
) {
  const command = runningCommand;
  const focus = decidePaletteCloseFocus({
    reopened: open,
    commandRunning: command !== undefined,
    restoreRequested,
    openedPath: from,
    currentPath: window.location.pathname,
  });
  // 開く前の要素がもうなければ(閉じる途中のダイアログの中にあったときなど)、見出しへ移す。body に落としたままにしないため。
  if (focus === "restore") focusOrMainHeading(target);
  if (focus !== "wait" || command === undefined) return;
  // closeAndRun が先に登録した後片付けが先に動き、決め直すときには runningCommand が空になっている。
  const again = () => settleFocus(target, restoreRequested, from);
  void command.then(again, again);
}

/**
 * コマンドパレットの開閉を扱う。どこから呼んでも同じ状態を共有する。
 *
 * 閉じ終えたら、開く前にフォーカスのあった要素へフォーカスを戻す。
 * 別の画面へ移っていれば戻さない。移った先の画面へは、アプリの枠(`useFocusOnNavigation`)が移す。
 * 選んだコマンドは `closeAndRun` で動かす。コマンドが Promise を返せば、解決するまで戻すかを決めずに待つ。
 * ほかの部品がフォーカスを受け取るときは(追加のダイアログを開くときなど)、`closeWithoutRestoringFocus` で閉じる。
 *
 * @returns 開いているかと、開閉を変える `setOpen`、反転する `toggle`、
 *   閉じてからコマンドを動かす `closeAndRun`、
 *   フォーカスを戻さずに閉じる `closeWithoutRestoringFocus`、
 *   閉じた後に戻す先の要素を読む `getReturnTarget`(戻し終えていれば null)、
 *   パレットの中身の `onCloseAutoFocus` に渡す `returnFocusAfterClose`、
 *   パレットの中身の `ref` に渡す `trackContent`。
 */
export function useCommandPalette() {
  return {
    open: useSyncExternalStore(subscribe, getSnapshot),
    setOpen,
    toggle,
    closeAndRun,
    closeWithoutRestoringFocus,
    getReturnTarget,
    returnFocusAfterClose,
    trackContent,
  };
}
