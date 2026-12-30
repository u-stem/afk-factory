import { useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { requestChanges } from "@/client/features/work-items/api/work-items-api";
import { focusInput } from "@/client/features/work-items/hooks/use-form-elements";
import {
  changeRequestDraftKey,
  dropsDraftAfterRequestFailure,
  parseChangeRequestDraft,
  reloadsAfterRequestFailure,
  requestFailureErrors,
  type RequestFormErrors,
  serializeChangeRequestDraft,
} from "@/client/features/work-items/lib/change-request-form";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { useSaveState } from "@/client/hooks/use-save-state";
import { readStoredDraft, writeStoredDraft } from "@/client/lib/draft-storage";
import { NO_ERRORS } from "@/client/lib/form-errors";

// 下書きを読む。読めない保存(プライベートモードなど)と、下書きがないことは、どちらも空から始める。
function readDraft(id: string): string {
  const read = readStoredDraft(
    changeRequestDraftKey(id),
    parseChangeRequestDraft,
  );
  return read.kind === "draft" ? read.values : "";
}

/**
 * 修正依頼のダイアログの入力、エラー、依頼を出す操作を扱う。
 *
 * 入力は、変わるたびに下書きとして localStorage に保存する。下書きはタスクごとに分ける。
 * 開いたときに下書きがあれば戻し、なければ空から始める。
 * 「破棄」と依頼の成功は、下書きをすぐ消し、入力を空に戻すのはダイアログが閉じる動きを終えた後にする。
 * 成功したら、画面の読み直しを待ってから閉じる。閉じた時点で、後ろの画面に、並んだ依頼が出ているようにするため。
 * 依頼を出す途中に閉じて開き直されたら、前の開き方で始めた結果は、開き直した後の入力、エラー、下書き、開閉に触れない。
 * 出せなかったとき、画面が古いもの(確認待ちでなくなった、もう依頼が並んでいる、タスクがない)は、画面を読み直してからエラーを出す。
 * タスクがないときと、確認待ちでなくなったとき、初期設定のタスクのときは、下書きを捨てる(`dropsDraftAfterRequestFailure`)。
 *
 * @param itemId 依頼を出すタスクの ID。
 * @param open ダイアログが開いているか。開いたときに、下書きを読み戻す。
 * @param close ダイアログを閉じる関数。依頼に成功したときに呼ぶ。
 * @returns `content` と、それを変える `setContent`。`errors` は、欄の下と保存の操作の近くに出すエラー。
 *   `textarea` は、入力欄の要素を登録する関数。フォーカスを移す先にする。
 *   `blank` は、何も書いていないか(「破棄」を出さない)。
 *   `saving` は依頼を出す途中か。`pending` はそれが少し続いたか(速い依頼で表示がちらつかないように、遅らせて true にする)。
 *   依頼に成功して閉じるときは、閉じる動きが終わるまで、どちらも変えない。
 *   `failures` は失敗した回数。同じ文のエラーが続いても、読み上げで知らせ直すために使う。
 *   `session` は開いた回数。閉じる動きの途中に開き直したときに、動きで前の状態から戻して見せず、作り直したい部品の `key` に使う。
 *   `submit` は依頼を出す。`discard` は下書きを捨てる。閉じる動きが終わったら、`resetAfterClose` を呼ぶこと。
 *   `takeRequested` は、依頼に成功して閉じたかを返して忘れる。閉じ終えたときに、フォーカスの移し先を決めるために呼ぶ。
 *   `focusField` は入力欄へフォーカスを移す。
 */
export function useChangeRequestForm(
  itemId: string,
  open: boolean,
  close: () => void,
) {
  const router = useRouter();
  const [content, setContent] = useState(() => readDraft(itemId));
  const [errors, setErrors] = useState<RequestFormErrors>(NO_ERRORS);
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const saveState = useSaveState(open);
  // 「破棄」か依頼の成功の後、閉じる動きが終わるまで入力を残すための印。動きの途中で戻すと、入力が替わるちらつきになる。
  const discarding = useRef(false);
  // 下書きを書けなかったままだと、保存の読み直しは今の入力を反映していない。開くときの判断で読めないものとして扱う。
  const writeFailed = useRef(false);
  // 依頼に成功して閉じるところか。閉じ終えたときのフォーカスの移し先を決めるのに使う(`takeRequested`)。
  const requested = useRef(false);
  // エラーの属性が付いた描画の後に、入力の欄へフォーカスを移す。
  const requestFocus = useFocusAfterRender<"content">(() =>
    focusInput(textarea.current),
  );

  const write = (draft: string | null) =>
    writeStoredDraft(changeRequestDraftKey(itemId), draft);

  useEffect(() => {
    // 破棄と依頼の成功の後は、下書きを消してある。残っている古い入力を書き戻さない。
    if (discarding.current) return;
    writeFailed.current = !write(serializeChangeRequestDraft(content));
    // 入力が変わったときだけ書く。
  }, [content]);

  // 入力とエラーを、空から始め直す。破棄の印も下ろすので、これ以降の入力は下書きに書かれる。
  const resetInputs = () => {
    discarding.current = false;
    setContent("");
    setErrors(NO_ERRORS);
  };

  // 開いたときに、下書きを読み直す。別のタブでの下書きの変化を取り込む。
  // 古い入力が一瞬でも描かれないよう、描画の前(レイアウトの段階)で済ませる。
  useLayoutEffect(() => {
    if (!open) return;
    requested.current = false;
    // 閉じる動きが終わる前に開き直されたときは、破棄を済ませる。
    if (discarding.current) resetInputs();
    if (writeFailed.current) return;
    const read = readStoredDraft(
      changeRequestDraftKey(itemId),
      parseChangeRequestDraft,
    );
    if (read.kind === "unavailable") return;
    const next = read.kind === "draft" ? read.values : "";
    setContent((current) => (current === next ? current : next));
    // 開閉が変わったときだけ動かす。
  }, [open]);

  // 閉じる動きが終わった後に呼ぶ。破棄していたときは、入力もここで空に戻す。
  const resetAfterClose = () => {
    saveState.markCloseSettled();
    if (discarding.current) {
      resetInputs();
      return;
    }
    setErrors(NO_ERRORS);
  };

  // 下書きをすぐ消す。閉じる動きの途中で再読み込みされても、復元されないようにする。
  // 入力は、閉じる動きが終わるまで残す。
  const markDiscarding = () => {
    discarding.current = true;
    writeFailed.current = !write(null);
  };

  // 依頼を出す途中は何もしない。
  const discard = () => {
    if (saveState.isSaving()) return;
    markDiscarding();
  };

  const submit = async () => {
    // 依頼を出す途中は、次の依頼を受け付けない。状態は描画まで反映されないので、ref で見る。
    // 成功して閉じる動きの間も受け付けない。
    if (saveState.isSaving() || discarding.current) return;
    const sessionOf = saveState.startSaving();
    // 保存中の状態を、閉じる動きの終わりか開き直しまで残すか。成功したときと、閉じた後に失敗が届いたときに残す。
    // 残した状態は useSaveState が下ろすので、ここでは下ろさない。
    let holding = false;
    try {
      const result = await requestChanges(itemId, content);
      if (result.ok) {
        // 開き直されていたら、開き直した後の入力、下書き、開閉には触れない。後ろの画面だけを読み直す。
        if (sessionOf() === "superseded") {
          await router.invalidate().catch(() => undefined);
          holding = saveState.holdIfClosed();
          return;
        }
        holding = true;
        requested.current = true;
        // 読み直しの間に閉じ終えるか開き直されたら、そこで保存中の状態を下ろす。入力を戻すのと同じ時点にするため。
        saveState.keepAfterSuccess();
        // 読み直しの途中に部品が外れても、下書きは消えているようにする。
        markDiscarding();
        // 閉じた時点で、後ろの画面に並んだ依頼が出ているよう、読み直しを待つ。読み直しに失敗しても、依頼は並んでいる。閉じる。
        await router.invalidate().catch(() => undefined);
        // 読み直しの間に開き直されていたら、保存中の状態は開き直しで下ろしてあり、入力も戻してある。
        // 開き直した後の開き方は閉じない。そこで始まった次の依頼や「破棄」が、破棄の印を立てていることがあるため。
        if (sessionOf() === "superseded") return;
        // 閉じる動きの途中なら、破棄の印を残してあるので、動きの終わり(resetAfterClose)で戻る。
        // 閉じる動きがもう終わっていたら、入力はそこで戻してある。もう一度戻す。
        saveState.closeAfterSuccess(close, resetInputs);
        return;
      }
      // 閉じた後に届いた失敗は見せない。閉じていく中身が変わったり、開く側のダイアログからフォーカスを奪ったりするため。
      // 下書きは残る。エラーは、閉じる動きの終わりで消える(resetAfterClose)。
      // 開き直されていたときも、古い入力のエラーを新しい開き方に出さない。
      if (sessionOf() !== "current") {
        holding = saveState.holdIfClosed();
        return;
      }
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      const next = requestFailureErrors(result);
      // もうこのタスクに依頼を出せないとき(タスクがない、確認待ちでなくなった、初期設定のタスク)は、下書きを捨てる。
      // 並んだ依頼があるときは、その依頼が動いた後に出せるので、残す。
      if (dropsDraftAfterRequestFailure(result)) markDiscarding();
      // 画面が古いときは、読み直して今の状態を出してから、エラーを出す。読み直しに失敗しても、エラーは出す。
      if (reloadsAfterRequestFailure(result)) {
        await router.invalidate().catch(() => undefined);
        if (sessionOf() !== "current") {
          holding = saveState.holdIfClosed();
          return;
        }
      }
      setErrors(next);
      saveState.countFailure();
      if (next.fields.content !== undefined) requestFocus("content");
    } finally {
      if (!holding) saveState.stopSaving();
    }
  };

  return {
    content,
    setContent,
    errors,
    textarea: (element: HTMLTextAreaElement | null) => {
      textarea.current = element;
    },
    blank: serializeChangeRequestDraft(content) === null,
    failures: saveState.failures,
    session: saveState.session,
    saving: saveState.saving,
    pending: saveState.pending,
    submit,
    discard,
    resetAfterClose,
    takeRequested: () => {
      const result = requested.current;
      requested.current = false;
      return result;
    },
    focusField: (options?: FocusOptions) =>
      focusInput(textarea.current, options),
  };
}
