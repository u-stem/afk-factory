import { useId } from "react";

import { SettingRow } from "@/client/components/setting-row";
import { AccentPicker } from "@/client/features/settings/components/accent-picker";
import { ThemePicker } from "@/client/features/settings/components/theme-picker";

/**
 * 設定の画面の「外観」のページの本文。テーマとアクセント色を置く。
 *
 * 選んだ値は、その場で画面に当て、このブラウザに保存する。
 */
export function AppearanceSettings() {
  const themeId = useId();
  const accentId = useId();

  return (
    <>
      <SettingRow labelId={themeId} title="テーマ">
        <ThemePicker labelledBy={themeId} />
      </SettingRow>
      <SettingRow
        labelId={accentId}
        title="アクセント色"
        description="選択中の項目、フォーカスの枠線、ボタンに使います。"
      >
        <AccentPicker labelledBy={accentId} />
      </SettingRow>
    </>
  );
}
