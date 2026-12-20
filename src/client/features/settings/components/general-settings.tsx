import { type ReactNode, useId } from "react";

import { SettingRow } from "@/client/components/setting-row";
import { AccentPicker } from "@/client/features/settings/components/accent-picker";
import { ThemePicker } from "@/client/features/settings/components/theme-picker";

/**
 * 設定の画面の「全般」のページの本文。テーマとアクセント色を置き、その下に `children`(「データの場所」と「版」の行)を置く。
 *
 * 選んだ値は、その場で画面に当て、このブラウザに保存する。
 * 機能どうしは import しないので、「データの場所」と「版」の行は、app が `children` として渡す。
 * `children` は、行(`SettingRow`)の並びにする。行は、同じ要素の直下に並べる(最初の行の線のため)。
 */
export function GeneralSettings({ children }: { children?: ReactNode }) {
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
      {children}
    </>
  );
}
