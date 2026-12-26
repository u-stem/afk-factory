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
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { useSaveState } from "@/client/hooks/use-save-state";
import {
  connectionFailureMessage,
  firstErrorField,
  type FormErrors,
  groupFieldErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";
import { isFocusLost } from "@/client/lib/main-content";

/** 数の欄で持つ、ファクトリーの設定の項目。選ぶ数の項目(`parallelRuns`、`parallelWrites`、`autoUpdateIntervalHours`)は、欄を持たないので含めない。 */
export type NumberSettingField = Exclude<
  {
    [K in keyof FactorySettings]: FactorySettings[K] extends number ? K : never;
  }[keyof FactorySettings],
  "parallelRuns" | "parallelWrites" | "autoUpdateIntervalHours"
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

// 欄の文字が、どれも、渡した値を表しているか。書き方だけの違い(`60.0` など)は、同じ値とみなす。
function hasValues<Field extends NumberSettingField>(
  texts: SettingTexts<Field>,
  fields: readonly Field[],
  values: Readonly<Record<Field, number>>,
): boolean {
  return fields.every((field) =>
    followsLoader(texts[field] ?? "", values[field]),
  );
}

// フォーカスが、行の欄のどれかにあるか。
function isInput(
  inputs: Readonly<Record<string, HTMLInputElement | null | undefined>>,
): boolean {
  return Object.values(inputs).some(
    (input) => input != null && input === document.activeElement,
  );
}

/**
 * 設定の画面の1行にある、数の欄(1つか2つ)の入力、エラー、保存を扱う。
 *
 * 保存の決まりは、ダイアログの外の入力欄(`useInlineAddForm`)にそろえる。
 * 速い保存では保存中の表示を出さず、少し続いたときだけ出す。保存の途中は、次の保存を受け付けない。
 * 送る値は、欄の文字を読んだ数(`parseSettingInput`)。範囲は確かめず、サーバーが返したエラーを欄の下に出す。
 * 失敗したら、最初のエラーの欄へフォーカスを移す。待つ間に、フォーカスをフォームの外へ移していたら、引き戻さない。
 * 成功したら、読み直してから知らせる。欄は空にせず、打った値を残す。
 * 読み直しで値が変わったら、人が触っていない欄だけを、新しい値に合わせる(`followsLoader`)。打ちかけの値を消さないため。
 *
 * @param fields 行の欄の項目。画面の上(左)から並べる。描画をまたいで同じ項目を渡す。
 * @param initial loader が読んだ、各項目の今の値。
 * @param options `fieldName` は、欄から、エラーの文の頭に付ける名前を返す関数。1つの行に欄が2つあるときに渡す(`settingErrorMessage`)。
 *   省くか undefined を返した欄は、名前を付けない。
 *   `describeError` は、欄のエラーの文を作る関数。渡すと、`fieldName` の文の代わりに使う。
 *   `defaults` は、各項目の既定の値。`restoreDefaults` が欄に入れる。
 * @returns 欄の文字のすべて `texts` と、1つを返す `text` と変える `setText`、
 *   欄に既定の値を入れる `restoreDefaults`、欄がすべて既定の値か `isDefault`、欄の値が保存した値と違うか `dirty`、エラー `errors`、保存の途中か `saving`、保存が少し続いたか `pending`、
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
  const inputs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({});
  const focusAfterRender = useFocusAfterRender<Field>((field) => {
    const input = inputs.current[field];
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
    // 保存で既定に戻ると、押した「既定に戻す」と、既定から変えた印が消える。
    const restores =
      defaults !== undefined &&
      hasValues(draft.texts, fields, defaults) &&
      fields.some((field) => initial[field] !== defaults[field]);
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
        const first = fields[0];
        // 欄を打って Enter で保存したときは、その欄に置いたままにする。
        if (restores && first !== undefined && !isInput(inputs.current)) {
          focusAfterRender(first);
        }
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
      if (field !== undefined) focusAfterRender(field);
    } finally {
      saveState.stopSaving();
    }
  };

  return {
    texts: draft.texts,
    dirty: !hasValues(draft.texts, fields, initial),
    isDefault:
      defaults !== undefined && hasValues(draft.texts, fields, defaults),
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
    inputRef: (field: Field) => (element: HTMLInputElement | null) => {
      inputs.current[field] = element;
    },
    save,
    announcement,
  };
}
