import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";

import {
  type FactorySettings,
  type SettingsFieldError,
  updateFactorySettings,
} from "@/client/features/factory/api/factory-api";
import { settingErrorMessage } from "@/client/features/factory/lib/setting-errors";
import {
  followsLoader,
  parseSettingInput,
} from "@/client/features/factory/lib/setting-input";
import { useBriefConfirmation } from "@/client/hooks/use-brief-confirmation";
import { useRowFocus } from "@/client/hooks/use-row-focus";
import { useSaveState } from "@/client/hooks/use-save-state";
import {
  connectionFailureMessage,
  firstErrorField,
  type FormErrors,
  groupFieldErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";

/** 数の欄で持つ、ファクトリーの設定の項目。選ぶ数の項目(`parallelRuns`、`parallelWrites`、`parallelDockerRuns`、`canceledWorkDays`、`autoUpdateIntervalHours`)は、欄を持たないので含めない。 */
export type NumberSettingField = Exclude<
  {
    [K in keyof FactorySettings]: FactorySettings[K] extends number ? K : never;
  }[keyof FactorySettings],
  | "parallelRuns"
  | "parallelWrites"
  | "parallelDockerRuns"
  | "canceledWorkDays"
  | "autoUpdateIntervalHours"
>;

/** 欄の文字。項目ごとに持つ。 */
export type SettingTexts<Field extends NumberSettingField> = Readonly<
  Partial<Record<Field, string>>
>;

function toTexts<Field extends NumberSettingField>(
  fields: readonly Field[],
  values: Readonly<Record<Field, number>>,
): SettingTexts<Field> {
  const texts: Partial<Record<Field, string>> = {};
  for (const field of fields) texts[field] = String(values[field]);
  return texts;
}

// 欄の文字が、渡した値と違う欄のうち、最初のもの。書き方だけの違い(`60.0` など)は、同じ値とみなす。
function firstDifferent<Field extends NumberSettingField>(
  texts: SettingTexts<Field>,
  fields: readonly Field[],
  values: Readonly<Record<Field, number>>,
): Field | undefined {
  return fields.find(
    (field) => !followsLoader(texts[field] ?? "", values[field]),
  );
}

/**
 * 設定の画面の1行にある、数の欄(1つか2つ)の入力、エラー、保存を扱う。
 *
 * 保存の決まりは、ダイアログの外の入力欄(`useInlineAddForm`)にそろえる。
 * 速い保存では保存中の表示を出さず、少し続いたときだけ出す。保存の途中は、次の保存を受け付けない。
 * 送る値は、欄の文字を読んだ数(`parseSettingInput`)。範囲は確かめず、サーバーが返したエラーを欄の下に出す。
 * 失敗したら、最初のエラーの欄へフォーカスを移す。待つ間に、フォーカスをフォームの外へ移していたら、引き戻さない。
 * 成功したら、読み直してから知らせる。欄は空にせず、打った値を残す。押した「保存」は消えるので、フォーカスを欄へ戻す。
 * 欄の値が保存した値と同じ間は、保存しない。前の値のエラーも消す。
 * 読み直しで値が変わったら、人が触っていない欄だけを、新しい値に合わせる(`followsLoader`)。打ちかけの値を消さないため。
 *
 * @param fields 行の欄の項目。画面の上(左)から並べる。描画をまたいで同じ項目を渡す。
 * @param initial loader が読んだ、各項目の今の値。
 * @param options `fieldName` は、欄から、エラーの文の頭に付ける名前を返す関数。1つの行に欄が2つあるときに渡す(`settingErrorMessage`)。
 *   省くか undefined を返した欄は、名前を付けない。
 *   `describeError` は、欄のエラーの文を作る関数。渡すと、`fieldName` の文の代わりに使う。
 *   `defaults` は、各項目の既定の値。`restoreDefaults` が欄に入れる。
 * @returns 欄の文字のすべて `texts` と、1つを返す `text` と変える `setText`、
 *   欄に既定の値を入れる `restoreDefaults`、欄を保存した値に戻してフォーカスを移す `cancel`、欄がすべて既定の値か `isDefault`、欄の値が保存した値と違うか `dirty`、エラー `errors`、保存の途中か `saving`、保存が少し続いたか `pending`、
 *   保存できたことを少しの間だけ示すか `saved`、欄に渡す ref を返す `inputRef`、保存する `save`、
 *   読み上げる最後の結果 `announcement`(結果ごとに増える `key` で、同じ文が続いても知らせ直せる)。
 */
export function useSettingForm<Field extends NumberSettingField>(
  fields: readonly Field[],
  initial: Readonly<Record<Field, number>>,
  options: {
    readonly fieldName?: ((field: Field) => string | undefined) | undefined;
    readonly describeError?:
      ((error: SettingsFieldError, field: Field) => string) | undefined;
    readonly defaults?: Readonly<Record<Field, number>> | undefined;
  },
) {
  const { fieldName, describeError, defaults } = options;
  const router = useRouter();
  // 欄の文字と、欄が最後に合わせた loader の値。
  const [draft, setDraft] = useState(() => ({
    texts: toTexts(fields, initial),
    basis: initial,
  }));
  // loader の値が変わったら、描画の中で合わせる。エフェクトで合わせると、古い値が一度描かれるため。
  // ほかの設定が変わっても loader のオブジェクトは替わるので、値で比べる。
  if (fields.some((field) => draft.basis[field] !== initial[field])) {
    const texts: Partial<Record<Field, string>> = { ...draft.texts };
    for (const field of fields) {
      const previous = draft.basis[field];
      if (
        previous !== initial[field] &&
        followsLoader(texts[field] ?? "", previous)
      ) {
        texts[field] = String(initial[field]);
      }
    }
    setDraft({ texts, basis: initial });
  }
  const [errors, setErrors] = useState<FormErrors<Field>>(NO_ERRORS);
  const [announcement, setAnnouncement] = useState<
    { readonly key: number; readonly text: string } | undefined
  >(undefined);
  const results = useRef(0);
  // 「既定に戻す」を押した回数。待っている間に押されたら、後から届いた前の値の誤りは出さない。
  const restored = useRef(0);
  // ダイアログの外の欄なので、開いたままとして扱う(useSaveState の JSDoc)。
  const saveState = useSaveState(true);
  const saved = useBriefConfirmation();
  const focus = useRowFocus<Field>();
  const changed = firstDifferent(draft.texts, fields, initial);
  // 保存した値に戻ったら、前の値のエラーを消す。
  if (changed === undefined && !saveState.saving && errors !== NO_ERRORS) {
    setErrors(NO_ERRORS);
  }

  const save = async () => {
    // 保存の途中は、次の保存を受け付けない。状態は描画まで反映されないので、ref で見る。
    if (changed === undefined || saveState.isSaving()) return;
    saveState.startSaving();
    // 前の保存の印は、次の保存を始めたら下ろす。保存中の印と重ねないため。
    saved.hide();
    const changes: Partial<Record<NumberSettingField, number>> = {};
    for (const field of fields) {
      changes[field] = parseSettingInput(draft.texts[field] ?? "");
    }
    const restoredBefore = restored.current;
    try {
      const result = await updateFactorySettings(changes);
      results.current += 1;
      const key = results.current;
      if (result.ok) {
        // 後ろの画面(サイドバーの状態など)に新しい値が出てから知らせる。読み直しに失敗しても、保存はできている。
        await router.invalidate().catch(() => undefined);
        setErrors(NO_ERRORS);
        setAnnouncement({ key, text: "保存しました。" });
        saved.show();
        focus.returnToField(changed);
        return;
      }
      if (restored.current !== restoredBefore) return;
      const next: FormErrors<Field> =
        result.reason === "invalid"
          ? groupFieldErrors(result.errors, fields, (error) => {
              const named = fields.find((field) => field === error.field);
              if (named === undefined) return settingErrorMessage(error);
              return (
                describeError?.(error, named) ??
                settingErrorMessage(error, fieldName?.(named))
              );
            })
          : { ...NO_ERRORS, form: connectionFailureMessage(result.reason) };
      const field = firstErrorField(next, fields);
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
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
    texts: draft.texts,
    cancel: () => {
      if (changed === undefined || saveState.isSaving()) return;
      setDraft((current) => ({ ...current, texts: toTexts(fields, initial) }));
      focus.focusField(changed);
    },
    dirty: changed !== undefined,
    isDefault:
      defaults !== undefined &&
      firstDifferent(draft.texts, fields, defaults) === undefined,
    restoreDefaults: () => {
      if (defaults === undefined) return;
      setDraft((current) => ({ ...current, texts: toTexts(fields, defaults) }));
      // 前の値の誤りは、欄の値と合わなくなるので消す。
      setErrors(NO_ERRORS);
      restored.current += 1;
    },
    text: (field: Field) => draft.texts[field] ?? "",
    setText: (field: Field, text: string) => {
      setDraft((current) => ({
        ...current,
        texts: { ...current.texts, [field]: text },
      }));
    },
    errors,
    saving: saveState.saving,
    pending: saveState.pending,
    saved: saved.shown,
    inputRef: focus.inputRef,
    save,
    announcement,
  };
}
