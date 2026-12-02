import { useLayoutEffect, useRef, useState } from "react";

import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { decideSaveClose } from "@/client/lib/save-close";

/**
 * 入力のフォームで、保存中の状態と、保存に成功して閉じる流れを扱う。
 *
 * 速い保存では、保存中の表示を出さない(`usePendingDelay`)。
 * 保存に成功して閉じるときは、閉じる動きが終わるまで、保存中の表示を変えない。
 * 保存の途中に閉じたときも、閉じているあいだは、保存中の表示を変えない。
 * 入力の値、エラー、下書き、成功したときに何をするかは、フォームの側が持つ。
 * ダイアログの外の欄にも使える。そのときは、`open` に `true` を渡し、`closeAfterSuccess`、`markCloseSettled`、`releaseAfterClose` は使わない。
 *
 * フォームの中で、ほかのレイアウトのエフェクトとの順を考えて呼ぶ。開閉が変わったときに、`isOpen` と閉じる動きの印を、このフックのエフェクトで更新するため。
 *
 * @param open ダイアログが開いているか。
 * @returns `saving` は保存の途中か(描画に使う)。`pending` は保存が少し続いたか。`failures` は失敗した保存の回数。
 *   `isSaving` は、保存の途中かを、描画を待たずに返す。二重の保存を、同じ描画の中で止めるのに使う。
 *   `isOpen` は、ダイアログが開いているかを最新の値で返す。保存の結果を待つ処理が、古い描画の値を見ないようにするため。
 *   `startSaving` は保存の途中の印を立てる。`stopSaving` は、閉じずに終わった保存の後に印を下ろす。
 *   `holdUntilClosed` は、閉じた後に届いた結果を見せないときに呼ぶ。保存中の状態を、閉じる動きの終わりか、開き直しまで残す。
 *   呼ぶ側は、`stopSaving` を呼ばないこと。閉じる動きがもう終わっていれば、すぐ下ろす。
 *   `countFailure` は、失敗の回数を1つ増やす。`markCloseSettled` は、閉じる動きが終わったときに呼ぶ。
 *   `closeAfterSuccess` は、保存に成功した後に閉じる。決め方は `decideSaveClose`。
 *   開いていれば、保存中の表示を保って `close` を呼ぶ。閉じる動きがもう終わっていれば、すぐ `reset` を呼ぶ。
 *   閉じる途中なら、保存中の表示を保つだけにする。フォームは、閉じる動きの終わりで入力を戻すこと。
 *   `closeAfterSuccess` と `holdUntilClosed` が残した保存中の状態は、`markCloseSettled` を呼んだときか、開き直したときに、このフックが下ろす。
 *   フォームは、閉じる動きが終わったときに `markCloseSettled` を呼ぶこと。呼ばないと、`isSaving()` が `true` のままになり、以降の保存がすべて断られる。
 *   これらの関数は、描画をまたいでも同じものを返す。
 */
export function useSaveState(open: boolean) {
  // 失敗した保存の回数。同じ文のエラーが続いても、読み上げで知らせ直すために使う。
  const [failures, setFailures] = useState(0);
  // 保存の途中か。二重の保存を同じ描画の中で止めるには、状態でなく ref で見る必要がある。
  const savingRef = useRef(false);
  // 描画に使う、保存の途中か。
  const [saving, setSaving] = useState(false);
  // 保存に成功して、閉じる動きが終わるのを待っているか。そのあいだは、保存中の表示を変えない。
  // 閉じ始めに「破棄」の薄い色が戻ったり、回る印が文字に戻ったりするのは、ちらつきになるため。
  const [settling, setSettling] = useState(false);
  // 保存が一定の時間続いたか。速い保存で、保存中の表示が一瞬だけ出るのを防ぐ。
  // 閉じているあいだも変えない。閉じる途中に、保存中の印が遅れて出ないようにするため。
  const pending = usePendingDelay(saving, settling || !open);
  // 保存の結果が届いた時点で、開いているか。保存の途中に閉じられたかを、古い描画の値でなく最新で見る。
  const openRef = useRef(open);
  // 閉じる動きが終わっているか。閉じる動きの途中に届いた結果で、見えている入力を変えないための印。
  const closeSettled = useRef(!open);
  // 閉じた後に届いた結果を見せずに、保存中の状態を残しているか。閉じる動きの終わりか開き直しで下ろす。
  const heldResult = useRef(false);
  // 関数は、ref と状態の更新関数だけを使うので、最初の描画で1度だけ作る。
  const [{ release, methods }] = useState(() => {
    const stopSaving = () => {
      savingRef.current = false;
      setSaving(false);
    };
    const releaseAfterClose = () => {
      heldResult.current = false;
      stopSaving();
      setSettling(false);
    };
    const methods = {
      isSaving: () => savingRef.current,
      isOpen: () => openRef.current,
      startSaving: () => {
        savingRef.current = true;
        setSaving(true);
      },
      stopSaving,
      holdUntilClosed: () => {
        if (closeSettled.current) {
          releaseAfterClose();
          return;
        }
        heldResult.current = true;
        setSettling(true);
      },
      countFailure: () => {
        setFailures((count) => count + 1);
      },
      markCloseSettled: () => {
        closeSettled.current = true;
        if (heldResult.current) releaseAfterClose();
      },
      closeAfterSuccess: (close: () => void, reset: () => void) => {
        const decision = decideSaveClose({
          open: openRef.current,
          closeSettled: closeSettled.current,
        });
        if (decision === "reset") {
          releaseAfterClose();
          reset();
          return;
        }
        heldResult.current = true;
        setSettling(true);
        if (decision === "close") close();
      },
    };
    return { release: releaseAfterClose, methods };
  });

  useLayoutEffect(() => {
    openRef.current = open;
    if (!open) return;
    closeSettled.current = false;
    if (heldResult.current) release();
  }, [open]);

  return { saving, pending, failures, ...methods };
}
