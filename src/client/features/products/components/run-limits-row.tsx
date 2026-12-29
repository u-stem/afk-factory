import { useId } from "react";

import {
  BelowFieldReveal,
  FieldError,
  FieldHint,
} from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { SettingRow } from "@/client/components/setting-row";
import { SettingSaveArea } from "@/client/components/setting-save-area";
import { UnitInput } from "@/client/components/unit-input";
import type { ProductDetail } from "@/client/features/products/api/products-api";
import { useRunLimitsForm } from "@/client/features/products/hooks/use-run-limits-form";
import {
  RUN_LIMIT_FIELDS,
  RUN_LIMIT_NAMES,
  runLimitFactoryNote,
  type RunLimitField,
  runLimitPlaceholder,
  runLimitValuesOf,
} from "@/client/features/products/lib/run-limits-form";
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
 * プロダクトの設定の画面の「1回の実行の上限」の行。時間と金額の欄を、横に並べる。
 *
 * 欄が空なら全体に従い、数があれば上書きする。「Issue と PR のラベル」の行と同じ決まりである。
 * 空の欄には、今の全体の値を薄い文字で見せる(`runLimitPlaceholder`)。上書きしている欄の全体の値は、行の下の文で見せる(`runLimitFactoryNote`)。
 * 2つの欄を、1つの「保存」でまとめて送る(`useRunLimitsForm`)。範囲の決まりは、サーバーが確かめ、誤りを欄の下に出す。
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
  const { runLimits } = product;
  const form = useRunLimitsForm(product);

  const startNotes =
    factory === null
      ? []
      : stageStartTexts(
          factory.settings,
          runLimitValuesOf(form.fields, runLimits),
          factory.limitDefaults.starts,
        );

  const factoryNote = runLimitFactoryNote(form.fields, runLimits.factory);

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
          void form.save();
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          {RUN_LIMIT_FIELDS.map((field) => {
            const spec = FIELD_SPECS[field];
            const labelId = `${baseId}-${field}-label`;
            const unitId = `${baseId}-${field}-unit`;
            const invalid = form.errors.fields[field] !== undefined;
            return (
              <div key={field} className="w-24 shrink-0">
                <span id={labelId} hidden>
                  {RUN_LIMIT_NAMES[field]}
                </span>
                <UnitInput
                  ref={form.inputRef(field)}
                  unit={spec.unit}
                  unitBefore={spec.unitBefore}
                  unitId={unitId}
                  aria-labelledby={`${titleId} ${labelId} ${unitId}`}
                  value={form.fields[field]}
                  placeholder={runLimitPlaceholder(
                    field,
                    runLimits.factory[field],
                  )}
                  onChange={(event) => form.setText(field, event.target.value)}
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
        </div>
        <SettingSaveArea
          titleId={titleId}
          form={form}
          beside={
            <>
              {/* 欄の順に並べる。文の頭の欄の名前で、どちらの誤りかを伝える。 */}
              {RUN_LIMIT_FIELDS.map((field) => (
                <FieldError
                  key={field}
                  id={`${baseId}-${field}-error`}
                  message={form.errors.fields[field]}
                />
              ))}
              <FieldError
                id={`${baseId}-form-error`}
                message={form.errors.form}
              />
            </>
          }
        >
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
        </SettingSaveArea>
      </form>
    </SettingRow>
  );
}
