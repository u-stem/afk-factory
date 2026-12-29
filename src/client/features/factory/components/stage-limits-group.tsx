import { SettingGroup } from "@/client/components/setting-group";
import type { StageUsages } from "@/client/features/factory/api/stage-usage-api";
import {
  limitFields,
  NumberSettingRow,
} from "@/client/features/factory/components/number-setting-row";
import type { SettingTexts } from "@/client/features/factory/hooks/use-setting-form";
import { stageUsageText } from "@/client/features/factory/lib/stage-usage";
import {
  type LimitDefaults,
  LIMITED_STAGE_LABELS,
  LIMITED_STAGES,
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
 * 「工程ごとの上限」のまとまり。工程ごとに、時間と金額の欄と「保存」の行を並べる。
 *
 * 畳まない。既定から変えた工程を、ページを開いただけで見つけられるようにするため。
 * 始められない組と、合計の知らせは、打ちかけの値(`typed`、`run`)で決める。保存の前に気づけるようにするため。
 *
 * @param props `saved` は保存した上限。`typed` は、打ちかけの値を重ねた上限。`run` は、打ちかけの値を重ねた、1回の実行の上限。
 *   `usages` は、工程ごとの最近の実績。読めていなければ null。
 *   `onTexts` は、欄の文字を受け取る。描画をまたいで同じ関数を渡す。
 */
export function StageLimitsGroup({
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
  return (
    <SettingGroup
      title="工程ごとの上限"
      description="1回の実行の上限の内側で、工程ごとに使える時間と金額を決めます。次に始めるか再開した実行から効きます。"
      footer={stageTotalText(typed, run)}
    >
      {LIMITED_STAGES.map((stage) => (
        <NumberSettingRow<StageLimitKey>
          key={stage}
          title={LIMITED_STAGE_LABELS[stage]}
          note={[stageUsageText(usages, stage)]}
          fields={limitFields<StageLimitKey, StageLimitKey>(
            stageTimeKey(stage),
            stageBudgetKey(stage),
          )}
          initial={saved}
          defaults={defaults.values}
          changed={stageLimitChangedText(stage, saved, defaults.values)}
          notes={[
            ...(stage === "prePrReviewTotal" ? [reviewTotalText(typed)] : []),
            stageStartText(stage, typed, run, defaults.starts),
          ].filter((note) => note !== undefined)}
          describeError={(error, field) =>
            stageLimitErrorText(
              stage,
              field,
              error.code === "out_of_range",
              defaults.ranges,
            )
          }
          onTexts={onTexts}
        />
      ))}
    </SettingGroup>
  );
}
