import { useSyncExternalStore } from "react";
import { focusMainHeading } from "@/client/hooks/use-main-heading-focus";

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

// 開いているダイアログが登録する、タイトルへフォーカスを移す関数。
let focusTitle: (() => void) | null = null;

function registerFocusTitle(focus: () => void) {
  focusTitle = focus;
  return () => {
    if (focusTitle === focus) focusTitle = null;
  };
}

function setOpen(next: boolean) {
  if (next === open) {
    // 開いたまま開くよう求められたときは、パレットが閉じてフォーカスを失うので、タイトルへ移す。
    // パレットの閉じる処理の後に移すため、1 周待つ。
    if (next) setTimeout(() => focusTitle?.(), 0);
    return;
  }
  if (next) {
    const active = document.activeElement;
    returnTarget = active instanceof HTMLElement ? active : null;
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

/**
 * 作業項目を追加するダイアログの開閉を扱う。どこから呼んでも同じ状態を共有する。
 *
 * @returns 開いているかと、開閉を変える `setOpen`、閉じた後に開く前の要素へフォーカスを戻す `restoreFocus`、
 *   タイトルへ移す関数をダイアログが登録する `registerFocusTitle`。開いたまま `setOpen(true)` を呼ぶと、タイトルへ移す。
 *   開く前の要素がもうなければ、本文の見出しへ移す。
 */
export function useAddWorkItemDialog() {
  return {
    open: useSyncExternalStore(subscribe, getSnapshot),
    setOpen,
    restoreFocus,
    registerFocusTitle,
  };
}
