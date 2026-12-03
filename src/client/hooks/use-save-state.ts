import { useLayoutEffect, useRef, useState } from "react";

import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import {
  decideSaveClose,
  nextSaveHold,
  type SaveHold,
  type SaveHoldEvent,
} from "@/client/lib/save-close";
import { judgeSaveSession } from "@/client/lib/save-session";

/**
 * 入力のフォームで、保存中の状態と、保存に成功して閉じる流れを扱う。
 *
 * 速い保存では、保存中の表示を出さない(`usePendingDelay`)。
 * 保存に成功して閉じるときは、閉じる動きが終わるまで、保存中の表示を変えない。
 * 保存の途中に閉じたときも、閉じているあいだは、保存中の表示を変えない。
 * 入力の値、エラー、下書き、成功したときに何をするかは、フォームの側が持つ。
 * ダイアログの外の欄にも使える。そのときは、`open` に `true` を渡し、`keepAfterSuccess`、`closeAfterSuccess`、`holdIfClosed`、`markCloseSettled` は使わない。
 * 閉じる動きの終わりも開き直しも来ないので、残した保存中の状態が下りないため。
 *
 * フォームの中で、ほかのレイアウトのエフェクトとの順を考えて呼ぶ。開閉が変わったときに、`isOpen`、開いた回数、閉じる動きの印を、このフックのエフェクトで更新するため。
 *
 * @param open ダイアログが開いているか。
 * @returns `saving` は保存の途中か(描画に使う)。`pending` は保存が少し続いたか。`failures` は失敗した保存の回数。
 *   `session` は開いた回数(描画に使う)。開き方ごとに作り直したい部品の `key` に使える。
 *   `isSaving` は、保存の途中かを、描画を待たずに返す。二重の保存を、同じ描画の中で止めるのに使う。
 *   `isOpen` は、ダイアログが開いているかを最新の値で返す。保存の結果を待つ処理が、古い描画の値を見ないようにするため。
 *   `startSaving` は保存の途中の印を立て、その保存を始めた開き方から見て、今どうなっているかを返す関数を返す(決め方は `judgeSaveSession`)。
 *   保存の結果を待つ処理は、この関数で、閉じて開き直された後の開き方に触れないようにする。
 *   `stopSaving` は、閉じずに終わった保存の後に印を下ろす。
 *   `keepAfterSuccess` は、保存に成功した後、閉じる前の処理(読み直しなど)を待ち始めるときに呼ぶ。保存中の状態を、閉じる動きの終わりか、開き直しまで残す。
 *   保存中の表示は止めない。開いたまま待つあいだは、ふだんの保存と同じ遅れで出す。
 *   待ち終えたら、`startSaving` が返した関数が `superseded` を返さない限り、`closeAfterSuccess` を呼ぶこと。
 *   開き直されていたら呼ばない。残した状態は開き直しで下ろしてあり、呼ぶと、開き直した後の開き方を閉じ、そこで始まった次の保存の印まで下ろすことがあるため。
 *   閉じる動きの終わりで下ろした後に呼んでも、閉じ終えているので、`reset` を呼んで印を下ろすだけになる。
 *   `holdIfClosed` は、結果を見せずに保存を終えるときに呼ぶ(閉じた後に届いた結果と、開き直される前に始めた保存の結果)。
 *   閉じていれば、保存中の状態を閉じる動きの終わりか開き直しまで残し、true を返す。閉じる動きの途中に保存中の表示が替わると、ちらつくため。
 *   閉じる動きがもう終わっていれば、すぐ下ろす(そのときも true を返す)。
 *   開いていれば(開き直した後)、何もせずに false を返す。呼ぶ側が `stopSaving` で下ろし、開き直した後の保存を受け付ける。
 *   保存の途中に開き直しても保存中の印は残る(開き直した後の表示も、その保存のもの)ので、その保存が下ろす必要がある。
 *   `keepAfterSuccess`、`closeAfterSuccess` を呼んだ保存と、`holdIfClosed` が true を返した保存では、呼ぶ側は `stopSaving` を呼ばないこと。
 *   残した保存中の状態は、このフックが下ろす。呼ぶ側が下ろすと、開き直した後に始まった次の保存の印まで下ろすことがあるため。
 *   `countFailure` は、失敗の回数を1つ増やす。`markCloseSettled` は、閉じる動きが終わったときに呼ぶ。
 *   `closeAfterSuccess` は、保存に成功した後に閉じる。決め方は `decideSaveClose`。
 *   開いていれば、保存中の表示を保って `close` を呼ぶ。閉じる動きがもう終わっていれば、すぐ `reset` を呼ぶ。
 *   閉じる途中なら、保存中の表示を保つだけにする。フォームは、閉じる動きの終わりで入力を戻すこと。
 *   これらが残した保存中の状態は、`markCloseSettled` を呼んだときか、開き直したときに、このフックが下ろす。決め方は `nextSaveHold`。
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
  // 保存中の表示を止めて、閉じる動きが終わるのを待っているか。描画に使う。
  // 閉じ始めに「破棄」の薄い色が戻ったり、回る印が文字に戻ったりするのは、ちらつきになるため。
  const [settling, setSettling] = useState(false);
  // 保存が一定の時間続いたか。速い保存で、保存中の表示が一瞬だけ出るのを防ぐ。
  // 閉じているあいだも変えない。閉じる途中に、保存中の印が遅れて出ないようにするため。
  const pending = usePendingDelay(saving, settling || !open);
  // 保存の結果が届いた時点で、開いているか。保存の途中に閉じられたかを、古い描画の値でなく最新で見る。
  const openRef = useRef(open);
  // 開いた回数。保存の結果が、保存を始めた後に開き直された開き方に触れないよう、保存の始めと比べる。
  const opens = useRef(0);
  // 描画に使う、開いた回数。
  const [session, setSession] = useState(0);
  // 閉じる動きが終わっているか。閉じる動きの途中に届いた結果で、見えている入力を変えないための印。
  const closeSettled = useRef(!open);
  // 保存中の状態を、閉じる動きの終わりか開き直しまで残しているか。
  const hold = useRef<SaveHold>("none");
  // 関数は、ref と状態の更新関数だけを使うので、最初の描画で1度だけ作る。
  const [{ apply, methods }] = useState(() => {
    const stopSaving = () => {
      savingRef.current = false;
      setSaving(false);
    };
    const apply = (event: SaveHoldEvent) => {
      const step = nextSaveHold(hold.current, event);
      hold.current = step.hold;
      setSettling(step.hold === "frozen");
      if (step.release) stopSaving();
    };
    const methods = {
      isSaving: () => savingRef.current,
      isOpen: () => openRef.current,
      startSaving: () => {
        savingRef.current = true;
        setSaving(true);
        const startedAt = opens.current;
        return () =>
          judgeSaveSession({
            open: openRef.current,
            startedAt,
            opens: opens.current,
          });
      },
      stopSaving,
      keepAfterSuccess: () => {
        apply({ type: "keepAfterSuccess" });
      },
      holdIfClosed: () => {
        if (openRef.current) return false;
        apply({ type: "holdUntilClosed", closeSettled: closeSettled.current });
        return true;
      },
      countFailure: () => {
        setFailures((count) => count + 1);
      },
      markCloseSettled: () => {
        closeSettled.current = true;
        apply({ type: "closeSettled" });
      },
      closeAfterSuccess: (close: () => void, reset: () => void) => {
        const decision = decideSaveClose({
          open: openRef.current,
          closeSettled: closeSettled.current,
        });
        apply({ type: "closeAfterSuccess", decision });
        if (decision === "reset") reset();
        if (decision === "close") close();
      },
    };
    return { apply, methods };
  });

  useLayoutEffect(() => {
    openRef.current = open;
    if (!open) return;
    opens.current += 1;
    setSession(opens.current);
    closeSettled.current = false;
    apply({ type: "reopened" });
  }, [open]);

  return { saving, pending, failures, session, ...methods };
}
