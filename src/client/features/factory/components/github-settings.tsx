import { useId } from "react";

import { IssueLabelField } from "@/client/components/issue-label-field";
import { SettingGroup } from "@/client/components/setting-group";
import { SettingRow } from "@/client/components/setting-row";
import { SwitchSettingRow } from "@/client/components/switch-setting-row";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { updateFactorySettings } from "@/client/features/factory/api/factory-api";
import { SettingsLoadFailed } from "@/client/features/factory/components/settings-load-failed";
import { issueLabelFailureMessages } from "@/client/features/factory/lib/setting-errors";
import { useSavedTextField } from "@/client/hooks/use-saved-text-field";
import type { SwitchState } from "@/client/lib/switch-state";

/**
 * 「Issue と PR のラベル」の行。接頭辞の欄と「保存」を置く。
 *
 * 欄の後ろに、固定の末尾を付けて見せる(`IssueLabelField`)。プロダクトが自分の接頭辞を決めていなければ、この接頭辞を使う。
 */
function IssueLabelRow({ prefix, suffix }: { prefix: string; suffix: string }) {
  const rowTitleId = useId();
  const field = useSavedTextField({
    loaded: prefix,
    save: (text) => updateFactorySettings({ issueLabelPrefix: text }),
    failureMessages: issueLabelFailureMessages,
  });

  return (
    <SettingRow
      labelId={rowTitleId}
      title="Issue と PR のラベル"
      description="足す Issue と、レビューする PR に付けるラベルです。"
    >
      <div className="@xl:w-72">
        <IssueLabelField field={field} labelId={rowTitleId} suffix={suffix} />
      </div>
    </SettingRow>
  );
}

/**
 * 設定の画面の「GitHub」のページの本文。Issue からの追加と、Issue と PR のラベルを置く。
 *
 * スイッチは、押したらすぐ保存する。ラベルの欄は、「保存」で保存する(`useSavedTextField`)。
 * `factory` は、ルートの loader が読んだファクトリーの状態。
 * 一度も読めていなければ(null)、行の代わりに、読めなかったことと再読み込みのボタンを出す。
 * `issueIntake` は、「Issue からの追加」の入切。アプリの枠が持ち、コマンドパレットと共有する。
 */
export function GitHubSettings({
  factory,
  issueIntake,
}: {
  factory: Factory | null;
  issueIntake: SwitchState;
}) {
  return factory === null ? (
    <SettingsLoadFailed message="GitHub の設定を読めませんでした。" />
  ) : (
    <SettingGroup>
      {/* 「Issue からの追加」は、それが使うラベルの行の上に置く。入れると何が起きるかを、先に読めるようにするため。 */}
      <SwitchSettingRow
        title="Issue からの追加"
        description="ラベルを付けた Issue からタスクを足します。"
        checked={issueIntake.checked}
        onCheckedChange={(next) => void issueIntake.setChecked(next)}
      />
      <IssueLabelRow
        prefix={factory.settings.issueLabelPrefix}
        suffix={factory.issueLabelSuffix}
      />
    </SettingGroup>
  );
}
