import { useId } from "react";

import { Phrases } from "@/client/components/phrases";
import { SettingRow } from "@/client/components/setting-row";
import type { StageUsages } from "@/client/features/factory/api/stage-usage-api";
import {
  limitFields,
  NumberSettingForm,
} from "@/client/features/factory/components/number-setting-row";
import type { SettingTexts } from "@/client/features/factory/hooks/use-setting-form";
import { stageUsageText } from "@/client/features/factory/lib/stage-usage";
import {
  type LimitDefaults,
  LIMITED_STAGE_LABELS,
  LIMITED_STAGES,
  type LimitedStage,
  reviewTotalText,
  type RunLimitValues,
  stageBudgetKey,
  stageLimitChangedText,
  stageLimitErrorText,
  type StageLimitKey,
  type StageLimitValues,
  stageStartText,
  stageTimeKey,
  stageTotalText,
} from "@/shared/stage-limit-text";

type OnTexts = (texts: SettingTexts<StageLimitKey>) => void;

/**
 * 「工程ごとの上限」の行。工程ごとに、時間と金額の欄と「保存」を、縦に並べる。
 *
 * 畳まない。既定から変えた工程を、ページを開いただけで見つけられるようにするため。
 * 始められない組と、合計の知らせは、打ちかけの値(`typed`、`run`)で決める。保存の前に気づけるようにするため。
 *
 * @param props `saved` は保存した上限。`typed` は、打ちかけの値を重ねた上限。`run` は、打ちかけの値を重ねた、1回の実行の上限。
 *   `usages` は、工程ごとの最近の実績。読めていなければ null。
 *   `onTexts` は、欄の文字を受け取る。描画をまたいで同じ関数を渡す。
 */
export function StageLimitsRow({
  saved,
  typed,
  run,
  defaults,
  usages,
  onTexts,
}: {
  saved: StageLimitValues;
  typed: StageLimitValues;
  run: RunLimitValues;
  defaults: LimitDefaults;
  usages: StageUsages | null;
  onTexts: OnTexts;
}) {
  const titleId = useId();
  const total = stageTotalText(typed, run);
  return (
    <SettingRow
      labelId={titleId}
      title="工程ごとの上限"
      description="1回の実行の上限の内側で、工程ごとに使える時間と金額を決めます。次に始めるか再開した実行から効きます。金額は API 料金に換算した目安です。"
    >
      <div className="min-w-0">
        <ul aria-labelledby={titleId} className="space-y-5">
          {LIMITED_STAGES.map((stage) => (
            <li key={stage}>
              <StageLimitForm
                stage={stage}
                saved={saved}
                notes={[
                  ...(stage === "prePrReviewTotal"
                    ? [reviewTotalText(typed)]
                    : []),
                  stageStartText(stage, typed, run, defaults.starts),
                ].filter((note) => note !== undefined)}
                defaults={defaults}
                usage={stageUsageText(usages, stage)}
                onTexts={onTexts}
              />
            </li>
          ))}
        </ul>
        {total !== undefined && (
          <p className="mt-5 text-[13px] text-pretty text-muted-foreground tabular-nums">
            <Phrases text={total} />
          </p>
        )}
      </div>
    </SettingRow>
  );
}

function StageLimitForm({
  stage,
  saved,
  notes,
  defaults,
  usage,
  onTexts,
}: {
  stage: LimitedStage;
  saved: StageLimitValues;
  notes: readonly string[];
  defaults: LimitDefaults;
  usage: string;
  onTexts: OnTexts;
}) {
  const titleId = useId();
  const fields = limitFields<StageLimitKey, StageLimitKey>(
    stageTimeKey(stage),
    stageBudgetKey(stage),
  );
  return (
    <>
      <h4 id={titleId} className="mb-2 text-[13px] font-medium">
        {LIMITED_STAGE_LABELS[stage]}
      </h4>
      <NumberSettingForm<StageLimitKey>
        titleId={titleId}
        fields={fields}
        initial={saved}
        defaults={defaults.values}
        changed={stageLimitChangedText(stage, saved, defaults.values)}
        notes={notes}
        describeError={(error, field) =>
          stageLimitErrorText(
            stage,
            field,
            error.code === "out_of_range",
            defaults.ranges,
          )
        }
        onTexts={onTexts}
      >
        {/* 欄の説明(aria-describedby)には入れない。欄に移るたびに、数字を長く読み上げないため。 */}
        <p className="pt-2 text-[13px] text-pretty text-muted-foreground tabular-nums">
          <Phrases text={usage} />
        </p>
      </NumberSettingForm>
    </>
  );
}
