import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import {
  type ProductDetail,
  setProductRunLimits,
} from "@/client/features/products/api/products-api";
import {
  firstUnsavedRunLimit,
  followLoadedRunLimits,
  followsLoadedRunLimits,
  RUN_LIMIT_FIELDS,
  type RunLimitField,
  type RunLimitsDraft,
  runLimitsDraftOf,
  runLimitSentValue,
  runLimitsFailureMessages,
  settleSavedRunLimits,
} from "@/client/features/products/lib/run-limits-form";
import { useBriefConfirmation } from "@/client/hooks/use-brief-confirmation";
import { useRowFocus } from "@/client/hooks/use-row-focus";
import { useSaveState } from "@/client/hooks/use-save-state";
import {
  firstErrorField,
  type FormErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";

/**
 * プロダクトの設定の画面の「1回の実行の上限」の、2つの欄の入力、エラー、保存を扱う。
 *
 * 保存の決まりは、設定の画面の数の欄(`useSettingForm`)にそろえる。2つの欄を、まとめて送る。
 * 読み直しで値が変わったら、人が触っていない欄を、新しい値に合わせる(`followLoadedRunLimits`)。
 * 保存して読み直したら、送った欄を、サーバーが整えた値にする(`settleSavedRunLimits`)。
 *
 * @param product 上限を持つプロダクト。
 * @returns 欄の文字 `fields` と変える `setText`、欄に渡す ref を返す `inputRef`、保存する `save`、欄を保存した値に戻す `cancel`、
 *   欄の値が保存した値と違うか `dirty`、エラー `errors`、保存の途中か `saving`、保存が少し続いたか `pending`、保存できたことを少しの間だけ示すか `saved`、
 *   読み上げる最後の結果 `announcement`(結果ごとに増える `key` で、同じ文が続いても知らせ直せる)。
 */
export function useRunLimitsForm(product: ProductDetail) {
  const router = useRouter();
  const { runLimits } = product;
  const [draft, setDraft] = useState<RunLimitsDraft>(() =>
    runLimitsDraftOf(runLimits),
  );
  // loader の値が変わったら、描画の中で合わせる。エフェクトで合わせると、古い値が一度描かれるため。
  if (!followsLoadedRunLimits(draft, runLimits)) {
    setDraft(followLoadedRunLimits(draft, runLimits));
  }
  const [errors, setErrors] = useState<FormErrors<RunLimitField>>(NO_ERRORS);
  const [announcement, setAnnouncement] = useState<
    { readonly key: number; readonly text: string } | undefined
  >(undefined);
  // ダイアログの外の欄なので、開いたままとして扱う(useSaveState の JSDoc)。
  const saveState = useSaveState(true);
  const saved = useBriefConfirmation();
  const focus = useRowFocus<RunLimitField>();
  const changed = firstUnsavedRunLimit(draft);
  // 保存した値に戻ったら、前の値のエラーを消す。
  if (changed === undefined && !saveState.saving && errors !== NO_ERRORS) {
    setErrors(NO_ERRORS);
  }

  const save = async () => {
    if (changed === undefined || saveState.isSaving()) return;
    saveState.startSaving();
    saved.hide();
    const sent = draft.fields;
    try {
      const result = await setProductRunLimits(product.id, {
        timeLimitMinutes: runLimitSentValue(sent.timeLimitMinutes),
        budgetUsd: runLimitSentValue(sent.budgetUsd),
      });
      const key = (announcement?.key ?? 0) + 1;
      if (result.ok) {
        // 読み直した値で、全体の値の薄い文字と添え書きも新しくなる。読み直せなくても、保存はできている。欄は、送った文字のまま残す。
        const reloaded = await router.invalidate().then(
          () => true,
          () => false,
        );
        if (reloaded) {
          setDraft((current) => settleSavedRunLimits(current, sent));
        }
        setErrors(NO_ERRORS);
        setAnnouncement({ key, text: "保存しました。" });
        saved.show();
        focus.returnToField(changed);
        return;
      }
      const next = runLimitsFailureMessages(result);
      const field = firstErrorField(next, RUN_LIMIT_FIELDS);
      setErrors(next);
      setAnnouncement({
        key,
        text: (field === undefined ? next.form : next.fields[field]) ?? "",
      });
      if (field !== undefined) focus.focusField(field);
    } finally {
      saveState.stopSaving();
    }
  };

  return {
    fields: draft.fields,
    setText: (field: RunLimitField, text: string) => {
      setDraft((current) => ({
        ...current,
        fields: { ...current.fields, [field]: text },
      }));
    },
    inputRef: focus.inputRef,
    save,
    cancel: () => {
      if (changed === undefined || saveState.isSaving()) return;
      setDraft(runLimitsDraftOf(runLimits));
      focus.focusField(changed);
    },
    dirty: changed !== undefined,
    errors,
    saving: saveState.saving,
    pending: saveState.pending,
    saved: saved.shown,
    announcement,
  };
}
