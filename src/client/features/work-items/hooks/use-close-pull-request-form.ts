import { useRouter } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  closeAndCancelWorkItem,
  closeAndRetryWorkItem,
  type CloseReason,
} from "@/client/features/work-items/api/work-items-api";
import {
  closePullRequestFailureOf,
  type ClosePullRequestMode,
} from "@/client/features/work-items/lib/close-pull-request-form";
import { useSaveState } from "@/client/hooks/use-save-state";

/**
 * PR を閉じて、やり直すか中止にするダイアログの、閉じる理由と、操作を扱う。
 *
 * 2つのダイアログ(`mode`)は、操作する API と、失敗の文だけが違う。
 *
 * 理由は必須で、選ぶまで操作を受け付けない。入力は下書きに残さず、閉じる動きが終わったら空に戻す。
 * 成功したら、画面の読み直しを待ってから閉じる。閉じた時点で、後ろの画面が「着手待ち」か「進行中」(やり直す)、「中止」(中止にする)になっているようにするため。
 * 成功はトーストで知らせない。「状態」とボタンの組が替わることが、結果であるため。
 * 出せなかったときは、ダイアログを開いたまま、保存の操作の近くに文を出す。
 * 画面が古いとき(今の状態ではできない、タスクがない)は、読み直してから出す。
 * PR を閉じた後に止まったとき(やり直しが続かなかった、タスクをまだ中止にできなかった)と、確かめた PR が違うときだけ、ダイアログを閉じて、エラーのトーストで知らせる。
 * PR は閉じ、タスクは中止になっているか、まだ何も閉じていないかで、このダイアログでできることがもうないため。
 * 確かめた PR の番号は、開いたときに決め、開いている間は変えない。後ろの画面が読み直されても、見せた番号と送る番号が食い違わないため。
 * 番号がなければ(今の実行に PR がない)、操作を受け付けない。
 * 操作の途中に閉じて開き直されたら、前の開き方で始めた結果は、開き直した後の入力、エラー、開閉に触れない。
 *
 * @param mode ダイアログの種類。`retry` は閉じてやり直し、`cancel` は閉じて中止にする。
 * @param itemId タスクの ID。
 * @param currentPrNumber 今の PR の番号。ダイアログを開いた時点の値を、確かめた番号として持つ。なければ null。
 * @param open ダイアログが開いているか。
 * @param close ダイアログを閉じる関数。
 * @returns `prNumber` は、ダイアログが見せ、送る PR の番号(なければ null)。
 *   `reason` は選んだ理由(まだなら null)で、`choose` は選ぶ関数。
 *   `error` は保存の操作の近くに出す文で、`failures` は失敗した回数(同じ文が続いても、読み上げで知らせ直すために使う)。
 *   `saving` は操作の途中か。`pending` はそれが少し続いたか。成功して閉じるときは、閉じる動きが終わるまで、どちらも変えない。
 *   `session` は開いた回数。開き方ごとに作り直したい部品の `key` に使う。
 *   `submit` は操作を始める。`resetAfterClose` は、閉じる動きが終わったときに呼ぶこと。
 *   `takeFinished` は、PR を閉じて閉じたかを返して忘れる。閉じ終えたときに、フォーカスの移し先を決めるために呼ぶ。
 */
export function useClosePullRequestForm(
  mode: ClosePullRequestMode,
  itemId: string,
  currentPrNumber: number | null,
  open: boolean,
  close: () => void,
) {
  const router = useRouter();
  const [reason, setReason] = useState<CloseReason | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);
  // 開いたときの PR の番号。開いている間と、閉じる動きの間は、読み直しで変わっても、この値を見せて送る。
  const [prNumber, setPrNumber] = useState(currentPrNumber);
  const saveState = useSaveState(open);
  // PR を閉じて、ダイアログを閉じるところか。閉じ終えたときのフォーカスの移し先を決めるのに使う(`takeFinished`)。
  const finished = useRef(false);

  const resetInputs = () => {
    setReason(null);
    setError(undefined);
  };

  // 開くたびに、空から始める。閉じる動きの途中に開き直されたときも、前の開き方の理由とエラーを残さないため。
  useLayoutEffect(() => {
    if (!open) return;
    finished.current = false;
    resetInputs();
    setPrNumber(currentPrNumber);
    // 開閉が変わったときだけ動かす。
  }, [open]);

  const submit = async () => {
    // 理由を選ぶまでと、操作の途中は、受け付けない。状態は描画まで反映されないので、保存の途中は ref で見る。
    if (reason === null || prNumber === null || saveState.isSaving()) return;
    finished.current = false;
    const sessionOf = saveState.startSaving();
    // 保存中の状態を、閉じる動きの終わりか開き直しまで残すか。成功したときと、閉じた後に失敗が届いたときに残す。
    let holding = false;
    // 成功したときと、PR を閉じた後に止まったときの、閉じ方。読み直しを待ってから閉じる。
    const closeAfterReload = async () => {
      holding = true;
      finished.current = true;
      saveState.keepAfterSuccess();
      await router.invalidate().catch(() => undefined);
      // 読み直しの間に開き直されていたら、開き直した後の開き方は閉じない。
      if (sessionOf() === "superseded") return;
      saveState.closeAfterSuccess(close, resetInputs);
    };
    try {
      const result =
        mode === "retry"
          ? await closeAndRetryWorkItem(itemId, reason, prNumber)
          : await closeAndCancelWorkItem(itemId, reason, prNumber);
      if (result.ok) {
        // 開き直されていたら、開き直した後の入力と開閉には触れない。後ろの画面だけを読み直す。
        if (sessionOf() === "superseded") {
          await router.invalidate().catch(() => undefined);
          holding = saveState.holdIfClosed();
          return;
        }
        await closeAfterReload();
        return;
      }
      // 閉じた後に届いた失敗は見せない。開き直されていたときも、古い入力のエラーを新しい開き方に出さない。
      if (sessionOf() !== "current") {
        holding = saveState.holdIfClosed();
        return;
      }
      const failure = closePullRequestFailureOf(mode, result);
      if (failure.place === "toast") {
        // PR は閉じ、タスクは中止になっている。読み直して今の状態を出し、ダイアログを閉じてから、知らせる。
        await closeAfterReload();
        notifyError(failure.message);
        return;
      }
      // 画面が古いときは、読み直して今の状態を出してから、エラーを出す。読み直しに失敗しても、エラーは出す。
      if (failure.reload) {
        await router.invalidate().catch(() => undefined);
        if (sessionOf() !== "current") {
          holding = saveState.holdIfClosed();
          return;
        }
      }
      setError(failure.message);
      saveState.countFailure();
    } finally {
      if (!holding) saveState.stopSaving();
    }
  };

  return {
    prNumber,
    reason,
    choose: (next: CloseReason) => {
      setReason(next);
    },
    error,
    failures: saveState.failures,
    session: saveState.session,
    saving: saveState.saving,
    pending: saveState.pending,
    submit,
    resetAfterClose: () => {
      saveState.markCloseSettled();
      resetInputs();
    },
    takeFinished: () => {
      const result = finished.current;
      finished.current = false;
      return result;
    },
  };
}
