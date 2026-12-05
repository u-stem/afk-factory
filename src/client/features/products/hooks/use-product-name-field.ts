import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import {
  type ProductDetail,
  renameProduct,
} from "@/client/features/products/api/products-api";
import {
  type NameFormErrors,
  nameSaveFailureErrors,
} from "@/client/features/products/lib/product-errors";
import {
  followLoadedName,
  type NameDraft,
  settleSavedName,
} from "@/client/features/products/lib/product-name-draft";
import { productScreenTitle } from "@/client/features/products/lib/product-page-path";
import { retitleRememberedScreens } from "@/client/hooks/use-back-target";
import { useBriefConfirmation } from "@/client/hooks/use-brief-confirmation";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { useSaveState } from "@/client/hooks/use-save-state";
import { NO_ERRORS } from "@/client/lib/form-errors";
import { isFocusLost } from "@/client/lib/main-content";

/**
 * プロダクトの設定の画面の、名前の欄の入力、エラー、保存を扱う。
 *
 * 保存の決まりは、設定の画面(`/settings`)の数の欄(`useSettingForm`)にそろえる。
 * 速い保存では保存中の表示を出さず、少し続いたときだけ出す。保存の途中は、次の保存を受け付けない。
 * 入力はそのまま送り、サーバーが返したエラーのコードから、欄の下の文を作る(`nameSaveFailureErrors`)。
 * 失敗したら、名前の欄へフォーカスを移す。待つ間に、フォーカスをフォームの外へ移していたら、引き戻さない。
 * 成功したら、読み直してから知らせる。見出し、サイドバー、タブの題が、新しい名前になってから知らせるため。
 * 成功しても欄は空にせず、保存した名前を出す。
 * 読み直しで名前が変わったら(別のタブで変えたなど)、人が触っていなければ、欄を新しい名前に合わせる(`followLoadedName`)。
 * 名前が変わったら、「戻る」に覚えたこのプロダクトの画面の名前も、付け直す。
 *
 * @param product 名前を変えるプロダクト。loader が読んだ今の値を渡す。
 * @returns 欄の文字 `text` と変える `setText`、エラー `errors`、保存の途中か `saving`、保存が少し続いたか `pending`、
 *   保存できたことを少しの間だけ示すか `saved`、欄に渡す `inputRef`、欄へフォーカスを移す `focusInput`、保存する `save`、
 *   読み上げる最後の結果 `announcement`(結果ごとに増える `key` で、同じ文が続いても知らせ直せる)。
 */
export function useProductNameField(
  product: Pick<ProductDetail, "id" | "name">,
) {
  const router = useRouter();
  const { id, name } = product;
  const [draft, setDraft] = useState<NameDraft>(() => ({
    text: name,
    basis: name,
  }));
  // loader の名前が変わったら、描画の中で合わせる。エフェクトで合わせると、古い名前が一度描かれるため。
  if (draft.basis !== name) setDraft(followLoadedName(draft, name));
  useEffect(() => {
    retitleRememberedScreens((href) => productScreenTitle(href, id, name));
  }, [id, name]);
  const [errors, setErrors] = useState<NameFormErrors>(NO_ERRORS);
  const [announcement, setAnnouncement] = useState<
    { readonly key: number; readonly text: string } | undefined
  >(undefined);
  const results = useRef(0);
  // ダイアログの外の欄なので、開いたままとして扱う(useSaveState の JSDoc)。
  const saveState = useSaveState(true);
  const saved = useBriefConfirmation();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const focusAfterError = useFocusAfterRender<"name">(() => {
    const input = inputRef.current;
    const active = document.activeElement;
    if (input?.form?.contains(active) === true || isFocusLost(active)) {
      input?.focus();
    }
  });

  const save = async () => {
    // 保存の途中は、次の保存を受け付けない。状態は描画まで反映されないので、ref で見る。
    if (saveState.isSaving()) return;
    saveState.startSaving();
    // 前の保存の印は、次の保存を始めたら下ろす。保存中の印と重ねないため。
    saved.hide();
    const sent = draft.text;
    try {
      const result = await renameProduct(id, { name: sent });
      results.current += 1;
      const key = results.current;
      if (result.ok) {
        // 読み直しに失敗しても、名前は変わっている。欄は、送った文字のまま残す。
        const reloaded = await router.invalidate().then(
          () => true,
          () => false,
        );
        if (reloaded) setDraft((current) => settleSavedName(current, sent));
        setErrors(NO_ERRORS);
        setAnnouncement({ key, text: "保存しました。" });
        saved.show();
        return;
      }
      const next = nameSaveFailureErrors(result);
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      setErrors(next);
      setAnnouncement({ key, text: next.fields.name ?? next.form ?? "" });
      if (next.fields.name !== undefined) focusAfterError("name");
    } finally {
      saveState.stopSaving();
    }
  };

  return {
    text: draft.text,
    setText: (text: string) => {
      setDraft((current) => ({ ...current, text }));
    },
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
