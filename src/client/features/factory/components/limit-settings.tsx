import { useCallback, useState } from "react";

import { SettingGroup } from "@/client/components/setting-group";
import type { Factory } from "@/client/features/factory/api/factory-api";
import type { StageUsages } from "@/client/features/factory/api/stage-usage-api";
import { CountLimitRow } from "@/client/features/factory/components/count-limit-row";
import {
  limitFields,
  NumberSettingRow,
} from "@/client/features/factory/components/number-setting-row";
import { SettingsLoadFailed } from "@/client/features/factory/components/settings-load-failed";
import { StageLimitsGroup } from "@/client/features/factory/components/stage-limits-group";
import type {
  NumberSettingField,
  SettingTexts,
} from "@/client/features/factory/hooks/use-setting-form";
import { typedSettings } from "@/client/features/factory/lib/setting-input";
import { stageStartTexts } from "@/shared/stage-limit-text";

const LIMIT_FIELDS = limitFields("timeLimitMinutes", "budgetUsd");

function LimitSettingGroups({
  factory,
  stageUsages,
}: {
  factory: Factory;
  stageUsages: StageUsages | null;
}) {
  const { settings } = factory;
  // まだ保存していない欄の文字。始められない組と合計の知らせを、保存の前に出すために持つ。
  const [texts, setTexts] = useState<SettingTexts<NumberSettingField>>({});
  const onTexts = useCallback(
    (changed: SettingTexts<NumberSettingField>) =>
      setTexts((current) => ({ ...current, ...changed })),
    [],
  );
  const typed = typedSettings(settings, texts);

  return (
    <>
      <SettingGroup title="1つの作業の上限">
        <NumberSettingRow
          title="1回の実行の上限"
          description="1回の実行に使える時間と金額です。やり直すと新しく数えます。金額は API の料金に換算した目安で、請求される額ではありません。"
          fields={LIMIT_FIELDS}
          initial={settings}
          notes={stageStartTexts(typed, typed, factory.limitDefaults.starts)}
          onTexts={onTexts}
        />
        <CountLimitRow
          field="gateRedoLimit"
          description="1つの作業で要件か設計のやり直しを依頼できる回数です。"
          factory={factory}
        />
      </SettingGroup>
      <SettingGroup title="修正とレビューの回数">
        <CountLimitRow
          field="ciFixLimit"
          description="「人の依頼を挟まない修正の回数」にも数えるので、小さいほうで止まります。"
          factory={factory}
        />
        <CountLimitRow
          field="automatedRevisionLimit"
          description="画面と CLI からの依頼を挟まずに、修正を続ける回数です。"
          factory={factory}
        />
        <CountLimitRow
          field="findingFixLimit"
          description="この回数に達したら、自動では直しません。"
          factory={factory}
        />
        <CountLimitRow
          field="rereviewLimit"
          description="人の操作を挟まずに再レビューを続ける回数です。増やすと、上限で止まっていた PR の再レビューが始まることがあります。"
          factory={factory}
        />
      </SettingGroup>
      <SettingGroup
        title="追加できるタスクの数"
        description="追加したタスクのうち終わっていないものがこの数に達したら、減るまで追加しません。"
      >
        <CountLimitRow field="issueOpenItemLimit" factory={factory} />
        <CountLimitRow field="pullRequestOpenItemLimit" factory={factory} />
        <CountLimitRow field="mcpOpenItemLimit" factory={factory} />
        <CountLimitRow field="improvementOpenItemLimit" factory={factory} />
      </SettingGroup>
      <SettingGroup title="監査の数">
        <CountLimitRow
          field="auditOpenItemLimit"
          description="終わっていない監査がこの数に達したら、減るまで自動では追加しません。あなたが依頼する監査には、この上限はありません。"
          factory={factory}
        />
        <CountLimitRow
          field="auditDailySampleLimit"
          description="注意が必要な変更と大きい変更の PR を除いて、1日に選ぶ数です。"
          factory={factory}
        />
      </SettingGroup>
      <StageLimitsGroup
        saved={settings}
        typed={typed}
        run={typed}
        defaults={factory.limitDefaults}
        usages={stageUsages}
        onTexts={onTexts}
      />
    </>
  );
}

/**
 * 設定の画面の「上限」のページの本文。時間と金額の上限と、回数と件数の上限を、すべて置く。
 *
 * 1か所に集めるのは、ほとんどの人が変えないためである。ほかのページには、選ぶことだけを残す。
 * 数の欄は、行ごとに「保存」で保存する(`useSettingForm`)。
 * `factory` は、ルートの loader が読んだファクトリーの状態。
 * 一度も読めていなければ(null)、行の代わりに、読めなかったことと再読み込みのボタンを出す。
 * `stageUsages` は、工程ごとの最近の実績。このページのルートの loader が読む。一度も読めていなければ null で、読めなかったことを書く。上限の欄と保存は、そのまま使える。
 */
export function LimitSettings({
  factory,
  stageUsages,
}: {
  factory: Factory | null;
  stageUsages: StageUsages | null;
}) {
  return factory === null ? (
    <SettingsLoadFailed message="上限の設定を読めませんでした。" />
  ) : (
    <LimitSettingGroups factory={factory} stageUsages={stageUsages} />
  );
}
