import { type ReactNode, useId } from "react";

import { Page } from "@/client/components/page";
import { SettingRow } from "@/client/components/setting-row";
import { AccentPicker } from "@/client/features/settings/components/accent-picker";
import { McpSection } from "@/client/features/settings/components/mcp-section";
import { ThemePicker } from "@/client/features/settings/components/theme-picker";

/**
 * 設定画面。
 *
 * 外観は、選んだ値をその場で画面に当て、このブラウザに保存する。
 * エージェントの節は、ファクトリーの機能の部品を `agentSection` で受け取る。機能どうしは import しないため。
 * その後ろに、MCP の節を置く。
 */
export function SettingsPage({ agentSection }: { agentSection: ReactNode }) {
  const appearanceId = useId();
  const themeId = useId();
  const accentId = useId();

  return (
    <Page title="設定">
      <section aria-labelledby={appearanceId} className="mt-9">
        <h2
          id={appearanceId}
          className="mb-1 text-[13px] font-semibold text-muted-foreground"
        >
          外観
        </h2>
        <SettingRow labelId={themeId} title="テーマ">
          <ThemePicker labelledBy={themeId} />
        </SettingRow>
        <SettingRow
          labelId={accentId}
          title="アクセント色"
          description="選択中の項目、フォーカスの枠、ボタンに使います。"
        >
          <AccentPicker labelledBy={accentId} />
        </SettingRow>
      </section>
      {agentSection}
      <McpSection />
    </Page>
  );
}
