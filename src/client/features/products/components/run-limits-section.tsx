import { useRouter } from "@tanstack/react-router";
import { useId, useState } from "react";

import {
  BelowFieldReveal,
  FieldError,
  SaveButton,
} from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { Input } from "@/client/components/ui/input";
import {
  type ProductDetail,
  setProductRunLimits,
} from "@/client/features/products/api/products-api";
import {
  followLoadedRunLimits,
  followsLoadedRunLimits,
  hasUnsavedRunLimits,
  RUN_LIMIT_FIELDS,
  type RunLimitField,
  runLimitModeText,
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
import { isComposing } from "@/client/lib/keyboard";
import { cn } from "@/client/lib/utils";
import type { Factory } from "@/shared/api-types";
import { stageStartTexts } from "@/shared/stage-limit-text";

// 欄ごとの見出しと、上書きの欄の単位。単位は、全体の設定の画面の欄にそろえる。
const FIELD_SPECS: Readonly<
  Record<
    RunLimitField,
    {
      readonly title: string;
      readonly unit: string;
      readonly unitBefore: boolean;
      readonly inputMode: "numeric" | "decimal";
    }
  >
> = {
  timeLimitMinutes: {
    title: "時間の上限",
    unit: "分",
    unitBefore: false,
    inputMode: "numeric",
  },
  budgetUsd: {
    title: "金額の上限",
    unit: "$",
    unitBefore: true,
    inputMode: "decimal",
  },
};

/**
 * プロダクトの設定の画面の「実行の上限」の節。1回の実行の時間と金額の上限を、項目ごとに、数の欄1つで決める。
 *
 * 欄が空なら全体に従い、数があれば上書きする。「Issue と PR のラベル」の節と同じ形である。
 * 空の欄には、今の全体の値を薄い文字で見せる(`runLimitPlaceholder`)。
 * 欄の下に、全体に従うか上書きするかを言葉で出し、欄の説明として結ぶ(`runLimitModeText`)。
 * 2つの項目を、1つの「保存」でまとめて送る。範囲の決まりは、サーバーが確かめ、誤りを欄の下に出す。
 * 読み直しで値が変わったら、人が触っていない欄を、新しい値に合わせる(`followLoadedRunLimits`)。
 * 保存して読み直したら、送った欄を、サーバーが整えた値にする(`settleSavedRunLimits`)。
 * 欄の上限では始められない工程があれば、欄の下で知らせる。保存は止めない。
 *
 * @param props `factory` は、工程ごとの上限を持つ、ファクトリーの状態。読めていなければ null で、知らせを出さない。
 */
export function RunLimitsSection({
  product,
  factory,
}: {
  product: ProductDetail;
  factory: Factory | null;
}) {
  const headingId = useId();
  const descriptionId = useId();
  const baseId = useId();
  const notesId = useId();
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
    <section aria-labelledby={headingId} className="mt-9">
      {/* 節の見出しは、控えめな名前と区切り線にする。 */}
      <h2
        id={headingId}
        className="mb-1 text-[13px] font-semibold text-muted-foreground"
      >
        実行の上限
      </h2>
      <div className="border-t border-border pt-6">
        <p
          id={descriptionId}
          className="text-sm text-pretty text-muted-foreground"
        >
          このプロダクトのタスクの、1回の実行に使える時間と金額です。空のときは設定の値を使います。変えた値は、次に始めるか再開した実行から効きます。
        </p>
        <form
          noValidate
          className="mt-4 min-w-0"
          aria-describedby={descriptionId}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="flex flex-col gap-5">
            {RUN_LIMIT_FIELDS.map((field) => {
              const spec = FIELD_SPECS[field];
              const titleId = `${baseId}-${field}-title`;
              const unitId = `${baseId}-${field}-unit`;
              const errorId = `${baseId}-${field}-error`;
              const modeId = `${baseId}-${field}-mode`;
              const text = draft.fields[field];
              const factoryValue = runLimits.factory[field];
              const invalid = errors.fields[field] !== undefined;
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
                <div key={field} className="min-w-0">
                  <label
                    id={titleId}
                    htmlFor={`${baseId}-${field}`}
                    className="text-sm font-medium"
                  >
                    {spec.title}
                  </label>
                  <div className="relative mt-2 w-28">
                    {spec.unitBefore && unit}
                    <Input
                      id={`${baseId}-${field}`}
                      aria-labelledby={`${titleId} ${unitId}`}
                      value={text}
                      placeholder={runLimitPlaceholder(field, factoryValue)}
                      onChange={(event) => update(field, event.target.value)}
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
                      // 全体に従うか上書きするかの文を、いつも結ぶ。始められない工程の知らせと、誤りは、出ている間だけ結ぶ。
                      aria-describedby={[
                        modeId,
                        ...(startNotes.length === 0 ? [] : [notesId]),
                        ...(invalid ? [errorId] : []),
                      ].join(" ")}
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
                  <p
                    id={modeId}
                    className="mt-1.5 text-sm text-muted-foreground"
                  >
                    {runLimitModeText(field, text, factoryValue)}
                  </p>
                  <FieldError id={errorId} message={errors.fields[field]} />
                </div>
              );
            })}
          </div>
          <BelowFieldReveal show={startNotes.length > 0}>
            <div
              id={notesId}
              className="space-y-1 pt-3 text-[13px] text-pretty text-muted-foreground tabular-nums"
            >
              {startNotes.map((note) => (
                <p key={note}>
                  <Phrases text={note} />
                </p>
              ))}
            </div>
          </BelowFieldReveal>
          <div className="mt-5">
            <SaveButton
              label="保存"
              saving={saveState.saving}
              pending={saveState.pending}
              saved={saved.shown}
              showShortcut={false}
              quiet={!hasUnsavedRunLimits(draft)}
            />
          </div>
          {/* 欄に結べないエラー(通信の失敗、プロダクトがない)は、保存の操作の近くに出す。 */}
          <FieldError id={`${baseId}-form-error`} message={errors.form} />
          {/* 保存の結果を読み上げる。key を替えて、同じ文が続いても知らせ直す。 */}
          <p aria-live="polite" className="sr-only">
            <span key={announcement?.key}>{announcement?.text}</span>
          </p>
        </form>
      </div>
    </section>
  );
}
