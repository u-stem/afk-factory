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

function setOpen(next: boolean) {
  open = next;
  for (const listener of listeners) listener();
}

function toggle() {
  setOpen(!open);
}

/**
 * コマンドパレットの開閉を扱う。どこから呼んでも同じ状態を共有する。
 *
 * @returns 開いているかと、開閉を変える `setOpen`、反転する `toggle`。
 */
export function useCommandPalette() {
  return {
    open: useSyncExternalStore(subscribe, getSnapshot),
    setOpen,
    toggle,
  };
}
