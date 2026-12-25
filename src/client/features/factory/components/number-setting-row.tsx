import { type ReactNode, useEffect, useId } from "react";

import {
  BelowFieldReveal,
  FieldError,
  SaveButton,
} from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { SettingRow } from "@/client/components/setting-row";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import {
  type NumberSettingField,
  type SettingTexts,
  useSettingForm,
} from "@/client/features/factory/hooks/use-setting-form";
import { isComposing } from "@/client/lib/keyboard";
import { cn } from "@/client/lib/utils";

/** 数の欄の1つ。`unit` は欄の中に添える単位で、`unitBefore` なら数の前に置く。`label` は、行に欄が2つあるときに見分ける名前。 */
export type FieldSpec<Field extends NumberSettingField> = {
  readonly field: Field;
  readonly unit: string;
  readonly unitBefore: boolean;
  readonly label?: string;
  readonly inputMode: "numeric" | "decimal";
};

/**
 * 時間と金額の2つの欄。上限の行が、欄のキーだけを替えて、単位と見分ける名前を揃えるために使う。
 *
 * @param timeField 時間の上限の項目。
 * @param budgetField 金額の上限の項目。
 */
export function limitFields<
  Time extends NumberSettingField,
  Budget extends NumberSettingField,
>(timeField: Time, budgetField: Budget): readonly FieldSpec<Time | Budget>[] {
  return [
    {
      field: timeField,
      unit: "分",
      unitBefore: false,
      label: "時間",
      inputMode: "numeric",
    },
    {
      field: budgetField,
      unit: "$",
      unitBefore: true,
      label: "金額",
      inputMode: "decimal",
    },
  ];
}

/** 数の欄の組が受け取るもの。行の題のほかの、欄と保存と、欄の下に出す文である。 */
type NumberSettingFormProps<Field extends NumberSettingField> = {
  readonly fields: readonly FieldSpec<Field>[];
  readonly initial: Readonly<Record<Field, number>>;
  readonly showLabels?: boolean;
  /** 既定の値。「既定に戻す」が、欄に入れる。渡さなければ、既定に戻す操作を持たない。 */
  readonly defaults?: Readonly<Record<Field, number>>;
  /** 保存した値が既定と違うことを言う文。渡すと、文の後ろに「既定に戻す」を出す。 */
  readonly changed?: string | undefined;
  /** 欄の値から分かる知らせの文。保存を止めない控えめな文である。 */
  readonly notes?: readonly string[];
  /** 欄の誤りの文を作る関数。省くと、欄の名前と範囲を言う(`settingErrorMessage`)。 */
  readonly describeError?: Parameters<
    typeof useSettingForm<Field>
  >[2]["describeError"];
  /** 欄の文字が変わるたびに、描いた後で受け取る関数。ほかの行の知らせが、打ちかけの値を使うときに渡す。描画をまたいで同じ関数を渡す。 */
  readonly onTexts?: (texts: SettingTexts<Field>) => void;
  readonly children?: ReactNode;
};

const NO_NOTES: readonly string[] = [];

/**
 * 設定の画面の、数の欄(1つか2つ)と「保存」の組。欄の下に、エラー、既定から変えた印、知らせ、`children`(添え書き)を置く。
 *
 * 「保存」は、欄の値が保存した値と違うときだけ、主な操作の見た目にする。同じ間は枠線だけにし、場所と大きさは変えない。
 * 押せる「保存」がいくつも並ぶ画面で、まだ保存していない行を見分けられるようにするため。
 * `titleId` は、欄の読み上げの名前の頭になる見出しの ID。
 * `showLabels` が真なら、欄の見分ける名前(`label`)を、欄の上にも見せる。単位だけでは欄を見分けられない行が使う。
 */
export function NumberSettingForm<Field extends NumberSettingField>({
  titleId,
  fields,
  initial,
  showLabels = false,
  defaults,
  changed,
  notes = NO_NOTES,
  describeError,
  onTexts,
  children,
}: NumberSettingFormProps<Field> & { readonly titleId: string }) {
  const baseId = useId();
  const form = useSettingForm(
    fields.map((spec) => spec.field),
    initial,
    {
      fieldName: (field) => fields.find((spec) => spec.field === field)?.label,
      defaults,
      describeError,
    },
  );
  const errorId = (field: Field) => `${baseId}-${field}-error`;
  const changedId = `${baseId}-changed`;
  const notesId = `${baseId}-notes`;
  const { texts } = form;
  useEffect(() => {
    onTexts?.(texts);
  }, [onTexts, texts]);

  return (
    <form
      noValidate
      className="min-w-0"
      onSubmit={(event) => {
        event.preventDefault();
        void form.save();
      }}
    >
      <div
        className={cn(
          "flex flex-wrap gap-2",
          showLabels ? "items-end" : "items-center",
        )}
      >
        {fields.map((spec) => {
          const unitId = `${baseId}-${spec.field}-unit`;
          const labelId = `${baseId}-${spec.field}-label`;
          const invalid = form.errors.fields[spec.field] !== undefined;
          const unit = (
            // 単位は欄の名前の一部として読ませる(aria-labelledby)。ここでは読み上げから外し、二度読ませない。
            <span
              id={unitId}
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute inset-y-0 flex items-center text-sm text-muted-foreground",
                spec.unitBefore ? "left-3" : "right-3",
              )}
            >
              {spec.unit}
            </span>
          );
          return (
            <div key={spec.field} className="w-28 shrink-0">
              {spec.label !== undefined && (
                <span
                  id={labelId}
                  className={
                    showLabels
                      ? "block pb-1 text-xs text-muted-foreground"
                      : "hidden"
                  }
                >
                  {spec.label}
                </span>
              )}
              <div className="relative">
                {spec.unitBefore && unit}
                {/* 全般のページの行と同じく、行の名前で欄を名付け、欄が2つなら見分ける名前と単位を足す。 */}
                <Input
                  ref={form.inputRef(spec.field)}
                  aria-labelledby={[
                    titleId,
                    ...(spec.label === undefined ? [] : [labelId]),
                    unitId,
                  ].join(" ")}
                  value={form.text(spec.field)}
                  onChange={(event) =>
                    form.setText(spec.field, event.target.value)
                  }
                  onKeyDown={(event) => {
                    // 変換を確定する Enter で、フォームを送らない。
                    if (
                      event.key === "Enter" &&
                      isComposing(event.nativeEvent)
                    ) {
                      event.preventDefault();
                    }
                  }}
                  aria-invalid={invalid || undefined}
                  aria-describedby={
                    [
                      ...(changed === undefined ? [] : [changedId]),
                      ...(notes.length === 0 ? [] : [notesId]),
                      ...(invalid ? [errorId(spec.field)] : []),
                    ].join(" ") || undefined
                  }
                  inputMode={spec.inputMode}
                  autoComplete="off"
                  spellCheck={false}
                  enterKeyHint="done"
                  className={cn(
                    "tabular-nums",
                    spec.unitBefore ? "pl-7" : "pr-9",
                  )}
                />
                {!spec.unitBefore && unit}
              </div>
            </div>
          );
        })}
        <SaveButton
          label="保存"
          saving={form.saving}
          pending={form.pending}
          saved={form.saved}
          showShortcut={false}
          quiet={!form.dirty}
        />
      </div>
      {/* 欄が横に並ぶので、エラーは欄の並びの下に、欄の順で出す。欄が2つの行では、文の頭の欄の名前で、どの欄の誤りかを伝える。 */}
      {fields.map((spec) => (
        <FieldError
          key={spec.field}
          id={errorId(spec.field)}
          message={form.errors.fields[spec.field]}
        />
      ))}
      {/* 欄に結べないエラー(通信の失敗)も、欄の下に出す。保存の操作(「保存」)が、欄の横にあるため。 */}
      <FieldError id={`${baseId}-form-error`} message={form.errors.form} />
      {/* 保存した値が既定と違う行だけが、印と「既定に戻す」を持つ。押しても、欄に既定の値を入れるだけで、「保存」を押すまで保存しない。 */}
      <BelowFieldReveal show={changed !== undefined}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 text-[13px]">
          <p id={changedId} className="text-pretty tabular-nums">
            {changed !== undefined && <Phrases text={changed} />}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-background dark:aria-disabled:hover:bg-input/30"
            // 欄がもう既定の値なら、押しても何も変わらない。フォーカスが行き場を失わないよう、disabled ではなく aria-disabled にする。
            aria-disabled={form.isDefault || undefined}
            aria-describedby={titleId}
            onClick={() => {
              if (!form.isDefault) form.restoreDefaults();
            }}
          >
            既定に戻す
          </Button>
        </div>
      </BelowFieldReveal>
      <BelowFieldReveal show={notes.length > 0}>
        <div
          id={notesId}
          className="space-y-1 pt-2 text-[13px] text-pretty text-muted-foreground tabular-nums"
        >
          {notes.map((note) => (
            <p key={note}>
              <Phrases text={note} />
            </p>
          ))}
        </div>
      </BelowFieldReveal>
      {children}
      {/* 保存の結果を読み上げる。key を替えて、同じ文が続いても知らせ直す。 */}
      <p aria-live="polite" className="sr-only">
        <span key={form.announcement?.key}>{form.announcement?.text}</span>
      </p>
    </form>
  );
}

/** 設定の画面の1行の、数の欄と「保存」(`NumberSettingForm`)。左に名前と説明を置く。 */
export function NumberSettingRow<Field extends NumberSettingField>({
  title,
  description,
  ...form
}: NumberSettingFormProps<Field> & {
  readonly title: string;
  readonly description: string;
}) {
  const titleId = useId();
  return (
    <SettingRow labelId={titleId} title={title} description={description}>
      <NumberSettingForm titleId={titleId} {...form} />
    </SettingRow>
  );
}
