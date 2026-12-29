import { type ReactNode, useId } from "react";

import { SettingGroup } from "@/client/components/setting-group";
import { SettingRow } from "@/client/components/setting-row";
import { AccentPicker } from "@/client/features/settings/components/accent-picker";
import { ThemePicker } from "@/client/features/settings/components/theme-picker";

/**
 * 設定の画面の「全般」のページの本文。テーマとアクセント色のまとまりを置き、その下に `children`(ほかのまとまり)を置く。
 *
 * 選んだ値は、その場で画面に当て、このブラウザに保存する。
 * 機能どうしは import しないので、更新、データの場所、通知のまとまり(`SettingGroup`)は、app が `children` として渡す。
 */
export function GeneralSettings({ children }: { children?: ReactNode }) {
  const themeId = useId();
  const accentId = useId();

  return (
    <>
      <SettingGroup title="見た目">
        <SettingRow labelId={themeId} title="テーマ" layout="stack">
          <ThemePicker labelledBy={themeId} />
        </SettingRow>
        <SettingRow
          labelId={accentId}
          title="アクセント色"
          description="選択中の項目、フォーカスの枠線、ボタンに使います。"
          layout="stack"
        >
          <AccentPicker labelledBy={accentId} />
        </SettingRow>
      </SettingGroup>
      {children}
    </>
  );
}
