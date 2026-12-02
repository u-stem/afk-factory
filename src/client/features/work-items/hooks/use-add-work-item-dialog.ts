import { useSyncExternalStore } from "react";

import { focusMainHeading } from "@/client/lib/main-content";

// 一覧のボタンとコマンドパレットが同じ開閉の状態を見るよう、モジュールで 1 つだけ持つ。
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

// 開く直前にフォーカスのあった要素。ダイアログには DialogTrigger がなく、Radix が戻す先を持たないため自分で覚える。
let returnTarget: HTMLElement | null = null;

// 開いたまま「開く」を求められた回数。ダイアログが、パレットが閉じた後にタイトルへ移すために数える。
let focusRequests = 0;

function getFocusRequests() {
  return focusRequests;
}

function setOpen(next: boolean) {
  if (next === open) {
    // 開いたまま開くよう求められたときは、パレットが閉じてフォーカスを失うので、ダイアログにタイトルへ移させる。
    if (next) {
      focusRequests += 1;
      for (const listener of listeners) listener();
    }
    return;
  }
  if (next) {
    const active = document.activeElement;
    // 閉じる動きの途中に開き直したときは、まだ戻していない、最初に開いた要素を残す。
    // そのときのフォーカスはダイアログの中にあり、閉じ終えると消えてしまうため。
    returnTarget ??= active instanceof HTMLElement ? active : null;
  }
  open = next;
  for (const listener of listeners) listener();
}

function restoreFocus() {
  const target = returnTarget;
  returnTarget = null;
  // コマンドパレットから開いたときは、覚えた要素がパレットと一緒に消えている。
  if (target !== null && target !== document.body && target.isConnected) {
    target.focus({ preventScroll: true });
    return;
  }
  focusMainHeading();
}

// 画面を移ったせいで閉じたときは戻さないが、覚えた要素は捨てる。
// 残すと、次に開いたときに `??=` が古い要素を戻す先にしてしまうため。
function discardFocusReturn() {
  returnTarget = null;
}

/**
 * 作業項目を追加するダイアログの開閉を扱う。どこから呼んでも同じ状態を共有する。
 *
 * @returns 開いているかと、開閉を変える `setOpen`、閉じた後に開く前の要素へフォーカスを戻す `restoreFocus`
 *   (開く前の要素がもうなければ、本文の見出しへ移す)、
 *   画面を移ったせいで閉じたときに、戻す先を捨てる `discardFocusReturn`、
 *   開いたまま `setOpen(true)` を呼ばれた回数 `focusRequests`。回数が増えたら、ダイアログはタイトルへフォーカスを移す。
 */
export function useAddWorkItemDialog() {
  return {
    open: useSyncExternalStore(subscribe, getSnapshot),
    setOpen,
    restoreFocus,
    discardFocusReturn,
    focusRequests: useSyncExternalStore(subscribe, getFocusRequests),
  };
}
