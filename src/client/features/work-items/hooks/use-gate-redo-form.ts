import { useRouter } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState } from "react";

import type { RedoGateResult } from "@/client/features/work-items/api/work-items-api";
import { focusInput } from "@/client/features/work-items/hooks/use-form-elements";
import {
  isBlankRedoNote,
  type RedoFailure,
  type RedoFormErrors,
  reloadsAfterRedoFailure,
} from "@/client/features/work-items/lib/gate-redo-form";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { useSaveState } from "@/client/hooks/use-save-state";
import { NO_ERRORS } from "@/client/lib/form-errors";

/**
 * 確認を待つ文書の直しを頼むダイアログの、入力、エラー、頼む操作を扱う。
 * 要件か設計のやり直しと、画面のモックアップの直しが使う。
 *
 * 注文は、ダイアログを閉じても、頼むまで残す。下書きとしては保存しない。
 * 頼むのに成功したら、画面の読み直しを待ってから閉じる。成功はトーストで知らせない。
 * 伝えるのは、後ろの画面である。
 *
 * - 要件か設計のやり直し: 「要件の確認」「設計の確認」の節が消え、回の一覧に、新しい回が出る
 * - モックアップの直し: 回は同じままで、「設計の確認」の節が、直していることを言う文に替わる
 *
 * 頼む途中に閉じて開き直されたら、前の開き方で始めた結果は、開き直した後の入力、エラー、開閉に触れない。
 * 断られたとき、見せた文書が今と違うかタスクがないときは、画面を読み直してからエラーを出す(`reloadsAfterRedoFailure`)。
 *
 * @param options `ask` は、注文を添えて頼む関数。頼む先がないときは undefined で、頼めない。
 *   `errorsOf` は、断られた結果を、ダイアログのエラーにする関数。
 *   `asksBlank` は、何も書いていない注文も送り、断られた理由を欄の下に出すか。省くと、送らない。
 *   `onReset` は、頼み終えて注文を空に戻すときに、ほかの入力も戻す関数。
 *   `seed` は、開いたときに、注文の欄に入れておく文。人が書いた注文があれば、入れない。省くと、空のまま開く。
 *   `open` は、ダイアログが開いているか。`close` は、ダイアログを閉じる関数で、頼むのに成功したときに呼ぶ。
 * @returns `note` と、それを変える `setNote`。`errors` は、欄の下と送る操作の近くに出すエラー。
 *   `textarea` は、入力欄の要素を登録する関数。フォーカスを移す先にする。
 *   `blank` は、何も書いていないか(送る操作を押せなくする)。
 *   `saving` は頼む途中か。`pending` はそれが少し続いたか。成功して閉じるときは、閉じる動きが終わるまで、どちらも変えない。
 *   `failures` は失敗した回数。同じ文のエラーが続いても、読み上げで知らせ直すために使う。
 *   `session` は開いた回数。開き直したときに作り直したい部品の `key` に使う。
 *   `submit` は頼む。`resetAfterClose` は、閉じる動きが終わったら呼ぶこと。
 *   `takeRedone` は、頼むのに成功して閉じたかを返して忘れる。閉じ終えたときに、フォーカスの移し先を決めるために呼ぶ。
 *   `focusField` は入力欄へフォーカスを移す。
 */
export function useGateRedoForm({
  ask,
  errorsOf,
  asksBlank = false,
  onReset,
  seed = "",
  open,
  close,
}: {
  ask: ((note: string) => Promise<RedoGateResult>) | undefined;
  errorsOf: (failure: RedoFailure) => RedoFormErrors;
  asksBlank?: boolean;
  onReset?: () => void;
  seed?: string;
  open: boolean;
  close: () => void;
}) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<RedoFormErrors>(NO_ERRORS);
  // 開いたときに、欄に入れておいた文。
  const seeded = useRef("");
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const saveState = useSaveState(open);
  // 頼むのに成功して閉じるところか。閉じ終えたときのフォーカスの移し先を決めるのに使う(`takeRedone`)。
  const redone = useRef(false);
  // 入力を空に戻すのは、閉じる動きが終わった後にする。動きの途中で戻すと、入力が消えるちらつきになる。
  const clearing = useRef(false);
  // エラーの属性が付いた描画の後に、入力の欄へフォーカスを移す。
  const requestFocus = useFocusAfterRender<"note">(() =>
    focusInput(textarea.current),
  );

  const resetInputs = () => {
    clearing.current = false;
    setNote("");
    setErrors(NO_ERRORS);
    onReset?.();
  };

  // 開いたときに、前の開き方の成功の印を捨てる。閉じる動きが終わる前に開き直されたときは、入力も戻す。
  useLayoutEffect(() => {
    if (!open) return;
    redone.current = false;
    if (clearing.current) resetInputs();
    // 人が書いた注文は、替えない。前に入れておいた文のままなら、新しい文に替える。
    const planted = seeded.current;
    setNote((now) => (now === "" || now === planted ? seed : now));
    seeded.current = seed;
    // 開閉が変わったときだけ動かす。
  }, [open]);

  // 閉じる動きが終わった後に呼ぶ。頼むのに成功していたときは、入力もここで空に戻す。
  const resetAfterClose = () => {
    saveState.markCloseSettled();
    if (clearing.current) {
      resetInputs();
      return;
    }
    setErrors(NO_ERRORS);
  };

  const submit = async () => {
    // 頼む途中は、次の頼みを受け付けない。状態は描画まで反映されないので、ref で見る。
    // 成功して閉じる動きの間も受け付けない。
    if (saveState.isSaving() || clearing.current) return;
    if (ask === undefined || (!asksBlank && isBlankRedoNote(note))) return;
    const sessionOf = saveState.startSaving();
    // 保存中の状態を、閉じる動きの終わりか開き直しまで残すか。成功したときと、閉じた後に失敗が届いたときに残す。
    // 残した状態は useSaveState が下ろすので、ここでは下ろさない。
    let holding = false;
    try {
      const result = await ask(note);
      if (result.ok) {
        // 開き直されていたら、開き直した後の入力と開閉には触れない。後ろの画面だけを読み直す。
        if (sessionOf() === "superseded") {
          await router.invalidate().catch(() => undefined);
          holding = saveState.holdIfClosed();
          return;
        }
        holding = true;
        redone.current = true;
        saveState.keepAfterSuccess();
        // 閉じる動きが終わるまで、入力を残す。
        clearing.current = true;
        // 閉じた時点で、後ろの画面が頼んだ後の状態に替わっているよう、読み直しを待つ。読み直しに失敗しても、頼みは届いている。閉じる。
        await router.invalidate().catch(() => undefined);
        if (sessionOf() === "superseded") return;
        saveState.closeAfterSuccess(close, resetInputs);
        return;
      }
      // 閉じた後に届いた失敗は見せない。閉じていく中身が変わったり、開く側のダイアログからフォーカスを奪ったりするため。
      // 開き直されていたときも、古い入力のエラーを新しい開き方に出さない。
      if (sessionOf() !== "current") {
        holding = saveState.holdIfClosed();
        return;
      }
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      const next = errorsOf(result);
      // 画面が古いときは、読み直して今の状態を出してから、エラーを出す。読み直しに失敗しても、エラーは出す。
      if (reloadsAfterRedoFailure(result)) {
        await router.invalidate().catch(() => undefined);
        if (sessionOf() !== "current") {
          holding = saveState.holdIfClosed();
          return;
        }
      }
      setErrors(next);
      saveState.countFailure();
      if (next.fields.note !== undefined) requestFocus("note");
    } finally {
      if (!holding) saveState.stopSaving();
    }
  };

  return {
    note,
    setNote,
    errors,
    textarea: (element: HTMLTextAreaElement | null) => {
      textarea.current = element;
    },
    blank: isBlankRedoNote(note),
    failures: saveState.failures,
    session: saveState.session,
    saving: saveState.saving,
    pending: saveState.pending,
    submit,
    resetAfterClose,
    takeRedone: () => {
      const result = redone.current;
      redone.current = false;
      return result;
    },
    focusField: (options?: FocusOptions) =>
      focusInput(textarea.current, options),
  };
}
