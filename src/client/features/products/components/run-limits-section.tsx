import { useRouter } from "@tanstack/react-router";
import { useId, useState } from "react";

import { FieldError, SaveButton } from "@/client/components/form-feedback";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import {
  type ProductDetail,
  setProductRunLimits,
} from "@/client/features/products/api/products-api";
import {
  followLabel,
  followLoadedRunLimits,
  followsLoadedRunLimits,
  RUN_LIMIT_FIELDS,
  type RunLimitEntry,
  type RunLimitField,
  type RunLimitsDraft,
  runLimitsDraftOf,
  runLimitSentValue,
  runLimitsFailureMessages,
  settleSavedRunLimits,
} from "@/client/features/products/lib/run-limits-form";
import { useBriefConfirmation } from "@/client/hooks/use-brief-confirmation";
import { useSaveState } from "@/client/hooks/use-save-state";
import { type FormErrors, NO_ERRORS } from "@/client/lib/form-errors";
import { isComposing } from "@/client/lib/keyboard";
import { cn } from "@/client/lib/utils";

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

// 選んだ丸は、縁を太くして中を埋める。選んだことを、色だけでなく形でも見分けられるようにするため。
const RADIO_CLASS =
  "size-4 shrink-0 rounded-full border border-input bg-background outline-none transition-[border-width] focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=checked]:border-[5px] data-[state=checked]:border-primary";

/**
 * プロダクトの設定の画面の「実行の上限」の節。1回の実行の時間と金額の上限を、項目ごとに、全体に従うか上書きするかで選ぶ。
 *
 * 選び方は、ラジオの組で見せる。選んだ状態は、色でなく、組の選択と、選択肢の名前で伝わる。
 * 「全体に従う」の名前には、今の全体の値を言葉で添える(`followLabel`)。
 * 2つの項目を、1つの「保存」でまとめて送る。範囲の決まりは、サーバーが確かめ、誤りを欄の下に出す。
 * 読み直しで値が変わったら、人が触っていない組を、新しい値に合わせる(`followLoadedRunLimits`)。
 * 保存して読み直したら、送った組を、サーバーが整えた値にする(`settleSavedRunLimits`)。
 */
export function RunLimitsSection({ product }: { product: ProductDetail }) {
  const headingId = useId();
  const descriptionId = useId();
  const baseId = useId();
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

  const update = (field: RunLimitField, change: Partial<RunLimitEntry>) => {
    setDraft((current) => ({
      ...current,
      fields: {
        ...current.fields,
        [field]: { ...current.fields[field], ...change },
      },
    }));
  };

  const save = async () => {
    if (saveState.isSaving()) return;
    saveState.startSaving();
    saved.hide();
    const sent = draft.fields;
    try {
      const result = await setProductRunLimits(product.id, {
        timeLimitMinutes: runLimitSentValue(
          sent.timeLimitMinutes.mode,
          sent.timeLimitMinutes.text,
        ),
        budgetUsd: runLimitSentValue(sent.budgetUsd.mode, sent.budgetUsd.text),
      });
      const key = (announcement?.key ?? 0) + 1;
      if (result.ok) {
        // 読み直した値で、全体の値の添え書きも新しくなる。読み直せなくても、保存はできている。欄は、送った文字のまま残す。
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
          このプロダクトの項目の、1回の実行に使える時間と金額です。全体に従う項目は、設定の画面の値を使います。変えた値は、次に始めるか再開した実行から効きます。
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
              const followId = `${baseId}-${field}-follow`;
              const overrideId = `${baseId}-${field}-override`;
              const entry = draft.fields[field];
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
                <fieldset key={field} className="min-w-0">
                  <legend id={titleId} className="text-sm font-medium">
                    {spec.title}
                  </legend>
                  <RadioGroup
                    value={entry.mode}
                    onValueChange={(value) =>
                      update(field, {
                        mode: value === "override" ? "override" : "follow",
                      })
                    }
                    aria-labelledby={titleId}
                    className="mt-2 grid gap-1"
                  >
                    <div className="flex min-h-9 items-center gap-2">
                      <RadioGroupItem
                        value="follow"
                        id={followId}
                        className={RADIO_CLASS}
                      />
                      <Label htmlFor={followId} className="font-normal">
                        {followLabel(field, runLimits.factory[field])}
                      </Label>
                    </div>
                    <div className="flex min-h-9 flex-wrap items-center gap-2">
                      <RadioGroupItem
                        value="override"
                        id={overrideId}
                        className={RADIO_CLASS}
                      />
                      <Label htmlFor={overrideId} className="font-normal">
                        上書きする
                      </Label>
                      {entry.mode === "override" && (
                        <div className="relative w-28 shrink-0">
                          {spec.unitBefore && unit}
                          <Input
                            aria-labelledby={`${titleId} ${unitId}`}
                            value={entry.text}
                            onChange={(event) =>
                              update(field, { text: event.target.value })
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
                            aria-describedby={invalid ? errorId : undefined}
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
                      )}
                    </div>
                  </RadioGroup>
                  <FieldError id={errorId} message={errors.fields[field]} />
                </fieldset>
              );
            })}
          </div>
          <div className="mt-5">
            <SaveButton
              label="保存"
              saving={saveState.saving}
              pending={saveState.pending}
              saved={saved.shown}
              showShortcut={false}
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
