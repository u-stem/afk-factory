import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { useBriefConfirmation } from "@/client/hooks/use-brief-confirmation";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { useSaveState } from "@/client/hooks/use-save-state";
import {
  type FormErrors,
  NO_ERRORS,
  type SingleFieldMessages,
} from "@/client/lib/form-errors";
import { isFocusLost } from "@/client/lib/main-content";
import {
  followLoadedText,
  settleSavedText,
  type TextDraft,
} from "@/client/lib/text-draft";

/**
 * 設定の画面の、文字の欄1つの入力、エラー、保存を扱う。
 *
 * 保存の決まりは、設定の画面の数の欄(`useSettingForm`)と、プロダクトの名前の欄にそろえる。
 * 速い保存では保存中の表示を出さず、少し続いたときだけ出す。保存の途中は、次の保存を受け付けない。
 * 入力はそのまま送り、サーバーが返した失敗から、欄の下の文を作る(`failureMessages`)。
 * 失敗したら、欄へフォーカスを移す。待つ間に、フォーカスをフォームの外へ移していたら、引き戻さない。
 * 成功したら、読み直してから知らせる。保存した値が、サイドバーなど後ろの画面に出てから知らせるため。
 * 成功しても欄は空にせず、保存した値を出す。押した「保存」は消えるので、フォーカスを欄へ戻す。
 * 欄の文字が保存した値と同じ間は、保存しない。前の文字のエラーも消す。
 * 読み直しで値が変わったら、人が触っていなければ、欄を新しい値に合わせる(`followLoadedText`)。
 * 欄は1行の `<input>` とみなす。複数行の欄(`<textarea>`)は、型引数 `Element` で伝える。
 *
 * @param loaded loader が読んだ、今の値。値がないときは空文字を渡す。
 * @param save 欄の文字を保存する関数。成功なら `{ ok: true }`、失敗なら `ok` が false の値を返す。
 * @param failureMessages 保存の失敗から、欄の下と保存の操作の近くに出す文を作る関数。
 * @returns 欄の文字 `text` と、人が打った文字に変える `setText`、画面が用意した値に入れ替えて前のエラーも消す `replaceText`、保存した値に戻して欄へフォーカスを移す `cancel`、欄の文字が保存した値と違うか `dirty`、エラー `errors`、保存の途中か `saving`、保存が少し続いたか `pending`、
 *   保存できたことを少しの間だけ示すか `saved`、欄に渡す `inputRef`、欄へフォーカスを移す `focusInput`、保存する `save`、
 *   読み上げる最後の結果 `announcement`(結果ごとに増える `key` で、同じ文が続いても知らせ直せる)。
 */
export function useSavedTextField<
  Failure extends { readonly ok: false },
  Element extends HTMLInputElement | HTMLTextAreaElement = HTMLInputElement,
>({
  loaded,
  save: saveText,
  failureMessages,
}: {
  loaded: string;
  save: (text: string) => Promise<{ readonly ok: true } | Failure>;
  failureMessages: (failure: Failure) => SingleFieldMessages;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<TextDraft>(() => ({
    text: loaded,
    basis: loaded,
  }));
  // loader の値が変わったら、描画の中で合わせる。エフェクトで合わせると、古い値が一度描かれるため。
  if (draft.basis !== loaded) setDraft(followLoadedText(draft, loaded));
  const [errors, setErrors] = useState<FormErrors<"value">>(NO_ERRORS);
  const [announcement, setAnnouncement] = useState<
    { readonly key: number; readonly text: string } | undefined
  >(undefined);
  const results = useRef(0);
  // replaceText で入れ替えた回数。保存を待つ間に入れ替わったかを、結果が届いたときに見分ける。
  const replacements = useRef(0);
  // ダイアログの外の欄なので、開いたままとして扱う(useSaveState の JSDoc)。
  const saveState = useSaveState(true);
  const saved = useBriefConfirmation();
  const inputRef = useRef<Element | null>(null);
  const focusField = useFocusAfterRender<"value">(() => {
    const input = inputRef.current;
    const active = document.activeElement;
    if (input?.form?.contains(active) === true || isFocusLost(active)) {
      input?.focus();
    }
  });

  const dirty = draft.text !== draft.basis;
  // 保存した値に戻ったら、前の文字のエラーを消す。
  if (!dirty && !saveState.saving && errors !== NO_ERRORS) {
    setErrors(NO_ERRORS);
  }

  const replaceText = (text: string) => {
    replacements.current += 1;
    setDraft((current) => ({ ...current, text }));
    // 前のエラーは、入れ替える前の文字のものなので、読み上げの文と一緒に消す。
    setErrors(NO_ERRORS);
    setAnnouncement(undefined);
  };

  const save = async () => {
    // 保存の途中は、次の保存を受け付けない。状態は描画まで反映されないので、ref で見る。
    if (!dirty || saveState.isSaving()) return;
    saveState.startSaving();
    // 前の保存の印は、次の保存を始めたら下ろす。保存中の印と重ねないため。
    saved.hide();
    const sent = draft.text;
    const replacementsAtSend = replacements.current;
    try {
      const result = await saveText(sent);
      results.current += 1;
      const key = results.current;
      if (result.ok) {
        // 読み直しに失敗しても、保存はできている。欄は、送った文字のまま残す。
        const reloaded = await router.invalidate().then(
          () => true,
          () => false,
        );
        if (reloaded) setDraft((current) => settleSavedText(current, sent));
        setErrors(NO_ERRORS);
        setAnnouncement({ key, text: "保存しました。" });
        saved.show();
        focusField("value");
        return;
      }
      const messages = failureMessages(result);
      // 待つ間に入れ替わっていたら、欄の理由は前の文字のものなので、出さない。通信の失敗など、欄に結べない文は出す。
      const field =
        replacements.current === replacementsAtSend
          ? messages.field
          : undefined;
      const { form } = messages;
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      setErrors({ fields: field === undefined ? {} : { value: field }, form });
      setAnnouncement({ key, text: field ?? form ?? "" });
      if (field !== undefined) focusField("value");
    } finally {
      saveState.stopSaving();
    }
  };

  return {
    text: draft.text,
    setText: (text: string) => {
      setDraft((current) => ({ ...current, text }));
    },
    replaceText,
    cancel: () => {
      if (!dirty || saveState.isSaving()) return;
      replaceText(draft.basis);
      focusField("value");
    },
    dirty,
    errors,
    saving: saveState.saving,
    pending: saveState.pending,
    saved: saved.shown,
    inputRef,
    focusInput: () => inputRef.current?.focus(),
    save,
    announcement,
  };
}
