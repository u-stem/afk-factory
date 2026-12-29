import { useRouter } from "@tanstack/react-router";
import { useId, useState } from "react";

import {
  BelowFieldReveal,
  FieldError,
  FieldHint,
  SaveButton,
} from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { SETTING_ROW_BELOW, SettingRow } from "@/client/components/setting-row";
import { UnitInput } from "@/client/components/unit-input";
import {
  type ProductDetail,
  setProductRunLimits,
} from "@/client/features/products/api/products-api";
import {
  followLoadedRunLimits,
  followsLoadedRunLimits,
  hasUnsavedRunLimits,
  RUN_LIMIT_FIELDS,
  RUN_LIMIT_NAMES,
  runLimitFactoryNote,
  type RunLimitField,
  runLimitPlaceholder,
  type RunLimitsDraft,
  runLimitsDraftOf,
  runLimitSentValue,
  runLimitsFailureMessages,
  runLimitValuesOf,
  settleSavedRunLimits,
} from "@/client/features/products/lib/run-limits-form";
import { useBriefConfirmation } from "@/client/hooks/use-brief-confirmation";
import { useSaveState } from "@/client/hooks/use-save-state";
import { type FormErrors, NO_ERRORS } from "@/client/lib/form-errors";
import type { Factory } from "@/shared/api-types";
import { stageStartTexts } from "@/shared/stage-limit-text";

// 欄の単位。設定の画面の「1回の実行の上限」の欄にそろえる。
const FIELD_SPECS: Readonly<
  Record<
    RunLimitField,
    {
      readonly unit: string;
      readonly unitBefore: boolean;
      readonly inputMode: "numeric" | "decimal";
    }
  >
> = {
  timeLimitMinutes: { unit: "分", unitBefore: false, inputMode: "numeric" },
  budgetUsd: { unit: "$", unitBefore: true, inputMode: "decimal" },
};

/**
 * プロダクトの設定の画面の「1回の実行の上限」の行。時間と金額の欄と「保存」を、横に並べる。
 *
 * 欄が空なら全体に従い、数があれば上書きする。「Issue と PR のラベル」の行と同じ決まりである。
 * 空の欄には、今の全体の値を薄い文字で見せる(`runLimitPlaceholder`)。上書きしている欄の全体の値は、行の下の文で見せる(`runLimitFactoryNote`)。
 * 2つの欄を、1つの「保存」でまとめて送る。範囲の決まりは、サーバーが確かめ、誤りを欄の下に出す。
 * 読み直しで値が変わったら、人が触っていない欄を、新しい値に合わせる(`followLoadedRunLimits`)。
 * 保存して読み直したら、送った欄を、サーバーが整えた値にする(`settleSavedRunLimits`)。
 * 欄の上限では始められない工程があれば、欄の下で知らせる。保存は止めない。
 *
 * @param props `factory` は、工程ごとの上限を持つ、ファクトリーの状態。読めていなければ null で、知らせを出さない。
 *   `groupDescriptionId` は、空の欄が全体の値を使うことを言う、箱の説明の ID。欄の説明として読ませる。
 */
export function RunLimitsRow({
  product,
  factory,
  groupDescriptionId,
}: {
  product: ProductDetail;
  factory: Factory | null;
  groupDescriptionId: string;
}) {
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const notesId = `${baseId}-notes`;
  const factoryNoteId = `${baseId}-factory`;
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

  const startNotes =
    factory === null
      ? []
      : stageStartTexts(
          factory.settings,
          runLimitValuesOf(draft.fields, runLimits),
          factory.limitDefaults.starts,
        );

  const factoryNote = runLimitFactoryNote(draft.fields, runLimits.factory);

  const update = (field: RunLimitField, text: string) => {
    setDraft((current) => ({
      ...current,
      fields: { ...current.fields, [field]: text },
    }));
  };

  const save = async () => {
    if (saveState.isSaving()) return;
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
        return;
      }
      const next = runLimitsFailureMessages(result);
      setErrors(next);
      const first = RUN_LIMIT_FIELDS.map((field) => next.fields[field]).find(
        (message) => message !== undefined,
      );
      setAnnouncement({ key, text: first ?? next.form ?? "" });
    } finally {
      saveState.stopSaving();
    }
  };

  return (
    <SettingRow
      labelId={titleId}
      title="1回の実行の上限"
      description="1回の実行に使える時間と金額です。次に始めるか再開した実行から効きます。"
    >
      <form
        noValidate
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          {RUN_LIMIT_FIELDS.map((field) => {
            const spec = FIELD_SPECS[field];
            const labelId = `${baseId}-${field}-label`;
            const unitId = `${baseId}-${field}-unit`;
            const invalid = errors.fields[field] !== undefined;
            return (
              <div key={field} className="w-24 shrink-0">
                <span id={labelId} hidden>
                  {RUN_LIMIT_NAMES[field]}
                </span>
                <UnitInput
                  unit={spec.unit}
                  unitBefore={spec.unitBefore}
                  unitId={unitId}
                  aria-labelledby={`${titleId} ${labelId} ${unitId}`}
                  value={draft.fields[field]}
                  placeholder={runLimitPlaceholder(
                    field,
                    runLimits.factory[field],
                  )}
                  onChange={(event) => update(field, event.target.value)}
                  aria-invalid={invalid || undefined}
                  // 出ていない文は、結ばない。
                  aria-describedby={[
                    groupDescriptionId,
                    ...(factoryNote === undefined ? [] : [factoryNoteId]),
                    ...(startNotes.length === 0 ? [] : [notesId]),
                    ...(invalid ? [`${baseId}-${field}-error`] : []),
                  ].join(" ")}
                  inputMode={spec.inputMode}
                />
              </div>
            );
          })}
          <SaveButton
            label="保存"
            saving={saveState.saving}
            pending={saveState.pending}
            saved={saved.shown}
            showShortcut={false}
            quiet={!hasUnsavedRunLimits(draft)}
          />
        </div>
        <div className={SETTING_ROW_BELOW}>
          {/* 欄が横に並ぶので、エラーは欄の並びの下に、欄の順で出す。文の頭の欄の名前で、どちらの誤りかを伝える。 */}
          {RUN_LIMIT_FIELDS.map((field) => (
            <FieldError
              key={field}
              id={`${baseId}-${field}-error`}
              message={errors.fields[field]}
            />
          ))}
          {/* 欄に結べないエラー(通信の失敗、プロダクトがない)も、保存の操作の近くに出す。 */}
          <FieldError id={`${baseId}-form-error`} message={errors.form} />
          <FieldHint id={factoryNoteId} message={factoryNote} />
          <BelowFieldReveal show={startNotes.length > 0}>
            <div
              id={notesId}
              className="space-y-1 pt-2 text-note text-pretty text-muted-foreground tabular-nums"
            >
              {startNotes.map((note) => (
                <p key={note}>
                  <Phrases text={note} />
                </p>
              ))}
            </div>
          </BelowFieldReveal>
          {/* 保存の結果を読み上げる。key を替えて、同じ文が続いても知らせ直す。 */}
          <p aria-live="polite" className="sr-only">
            <span key={announcement?.key}>{announcement?.text}</span>
          </p>
        </div>
      </form>
    </SettingRow>
  );
}
