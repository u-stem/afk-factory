import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import { continueWorkItem } from "@/client/features/work-items/api/work-items-api";
import { focusInput } from "@/client/features/work-items/hooks/use-form-elements";
import {
  CONTINUE_RELOAD_FAILURE_ERRORS,
  continueFailureOf,
  type InputFormErrors,
  inputNoteDraftKey,
  serializeInputNoteDraft,
  startingInputNote,
} from "@/client/features/work-items/lib/input-request";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { useSaveState } from "@/client/hooks/use-save-state";
import { writeStoredDraft } from "@/client/lib/draft-storage";
import { NO_ERRORS } from "@/client/lib/form-errors";

/**
 * 入力待ちのカードの、補足の入力、エラー、「続ける」を送る操作を扱う。
 *
 * 補足は、変わるたびに下書きとして localStorage に保存する。下書きは項目ごとに持ち、どの止まりに書いたかを一緒に残す。
 * 開いたときは、今の止まりの下書き、サーバーが持つ補足、空の順に選ぶ。
 * 開いている間に止まりが替わっても、打った文は残す。見直して、渡すか決められるように、新しい止まりの下書きとして保存し直す。
 * 成功したら、下書きを消し、以後は書かずに、画面の読み直しを待つ。読み直せないまま別の止まりが来たときは、送った文を欄から外し、開いたときと同じ値に戻す。トーストは出さない。読み直した画面が、フォームを答えた後の表示に替える。
 * 成功した後に画面を読み直せなかったときは、続ける操作は通っているので、開き直すよう、ボタンの近くで知らせる。
 * 入力は、失敗しても消さない。今の状態では続けられなかったときと、項目がないときは、画面を読み直してから、エラーのトーストで知らせる。
 * 補足が決まりに合わなければ欄の下に、通信とサーバーの失敗はボタンの近くに出す。
 * 送る途中は、次の「続ける」を受け付けない。
 *
 * @param itemId 続ける作業項目の ID。
 * @param stop 入力を待っている止まりの ID と、サーバーが持つ補足。
 * @returns `note` と、それを変える `setNote`。`errors` は、欄の下と、ボタンの近くに出すエラー。
 *   `textarea` は、入力欄の要素を登録する関数。エラーの後にフォーカスを移す先にする。
 *   `saving` は送る途中か。`pending` はそれが少し続いたか(速い送信で表示がちらつかないように、遅らせて true にする)。
 *   `failures` は失敗した回数。同じ文のエラーが続いても、読み上げで知らせ直すために使う。
 *   `submit` は補足を渡して続ける。
 */
export function useInputRequestForm(
  itemId: string,
  stop: { readonly id: string; readonly note: string | null },
) {
  const router = useRouter();
  const [note, setNote] = useState(() =>
    startingInputNote(itemId, stop, (key) => localStorage.getItem(key)),
  );
  const [errors, setErrors] = useState<InputFormErrors>(NO_ERRORS);
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  // 続ける操作が通った止まりの ID。通った後は、下書きを書かない。読み直しで止まりの補足が替わっても、送った文が下書きとして戻らないため。
  const submittedFor = useRef<string | null>(null);
  // 受け付けた後の送信中の状態は、画面の側の入れ替わり(カードが答えた後の表示に替わる)で外れる。ダイアログではないので、いつも開いているものとして扱う。
  const saveState = useSaveState(true);
  const requestFocus = useFocusAfterRender<"note">(() =>
    focusInput(textarea.current),
  );

  useEffect(() => {
    if (submittedFor.current !== null) return;
    writeStoredDraft(
      inputNoteDraftKey(itemId),
      serializeInputNoteDraft(stop.id, note, stop.note),
    );
    // 入力か、止まりが替わったときだけ書く。
  }, [note, stop.id, stop.note]);

  useEffect(() => {
    // 送った後に読み直せず、フォームが残ったまま、別の止まりが来たとき。送った文は、新しい止まりへの補足ではないので、開いたときと同じ値に戻す。
    if (submittedFor.current !== null && submittedFor.current !== stop.id) {
      submittedFor.current = null;
      setNote(
        startingInputNote(itemId, stop, (key) => localStorage.getItem(key)),
      );
    }
  }, [itemId, stop]);

  const submit = async () => {
    // 送る途中は、次の「続ける」を受け付けない。状態は描画まで反映されないので、ref で見る。
    if (saveState.isSaving()) return;
    saveState.startSaving();
    try {
      const result = await continueWorkItem(itemId, stop.id, note);
      if (result.ok) {
        // 読み直した画面は、この止まりを「答えた」ものとして出す。下書きは、もう要らない。
        submittedFor.current = stop.id;
        writeStoredDraft(inputNoteDraftKey(itemId), null);
        const reloaded = await router.invalidate().then(
          () => true,
          () => false,
        );
        // 読み直せなくても、続ける操作は通っている。入力は残し、開き直すよう知らせる。
        if (!reloaded) {
          setErrors(CONTINUE_RELOAD_FAILURE_ERRORS);
          saveState.countFailure();
        }
        return;
      }
      const failure = continueFailureOf(result);
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      if (failure.reload) await router.invalidate().catch(() => undefined);
      setErrors(failure.errors);
      saveState.countFailure();
      if (failure.notice !== undefined) notifyError(failure.notice);
      if (failure.errors.fields.note !== undefined) requestFocus("note");
    } finally {
      saveState.stopSaving();
    }
  };

  return {
    note,
    setNote,
    errors,
    textarea: (element: HTMLTextAreaElement | null) => {
      textarea.current = element;
    },
    saving: saveState.saving,
    pending: saveState.pending,
    failures: saveState.failures,
    submit,
  };
}
