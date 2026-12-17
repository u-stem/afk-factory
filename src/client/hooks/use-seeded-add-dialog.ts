import { useCallback, useSyncExternalStore } from "react";

import { createSharedDialog } from "@/client/hooks/use-shared-dialog";
import { createValueStore } from "@/client/lib/value-store";

/**
 * 作業項目の追加のダイアログを、ほかの画面が用意した入力から開くための、初めの入力。
 *
 * 通常の追加のダイアログの下書き(localStorage)には、読みも書きもしない。入力は、このダイアログが開いている間だけ、メモリに持つ。
 */
export type AddSeed = {
  readonly title: string;
  readonly description: string;
  /** 足す項目を結ぶ、改善の案の番号。 */
  readonly auditProposal: number;
  /** 閉じ終えたとき、開く前の要素がもうなければ、本文の見出しの代わりに呼ぶ。開いた画面が、移し先を決める。 */
  readonly returnFocus: () => void;
};

// 通常の追加のダイアログ(`useAddWorkItemDialog`)とは、別の開閉の状態を持つ。同じ組に入るので、一方が開くと、もう一方は場を譲る。
const useSeededDialog = createSharedDialog();
const seedStore = createValueStore<AddSeed>();

/**
 * 用意した入力から作業項目を追加するダイアログの開閉を扱う。どこから呼んでも同じ状態を共有する。
 *
 * 機能は、ほかの機能を import できない。改善の案の画面は、このフックで入力を渡して開き、追加のダイアログが同じフックで受け取る。
 * 入力は、閉じた後も、次に開くまで持つ。閉じる動きの間も、中身を描き続けるため。
 *
 * @returns `createSharedDialog` が作るフックの値に、`seed` と `openWith` を足したもの。
 *   `seed` は今の入力で、一度も開いていなければ undefined。
 *   `openWith` は、入力を置いて開く。押した要素へ、閉じ終えたときにフォーカスを戻す。
 */
export function useSeededAddDialog() {
  const dialog = useSeededDialog();
  const seed = useSyncExternalStore(seedStore.subscribe, seedStore.get);
  const { setOpen } = dialog;
  const openWith = useCallback(
    (next: AddSeed) => {
      seedStore.set(next);
      setOpen(true);
    },
    [setOpen],
  );
  return { ...dialog, seed, openWith };
}
