import { useId } from "react";

import { Page } from "@/client/components/page";
import type { GithubOwnerList } from "@/client/features/settings/api/github-owners-api";
import { AccentPicker } from "@/client/features/settings/components/accent-picker";
import { GithubOwnersSection } from "@/client/features/settings/components/github-owners-section";
import { SettingRow } from "@/client/features/settings/components/setting-row";
import { ThemePicker } from "@/client/features/settings/components/theme-picker";

/**
 * 設定画面。
 *
 * 外観は、選んだ値をその場で画面に当て、このブラウザに保存する。
 * GitHub の owner は、ファクトリーがどの GitHub で作業するかの設定なので、サーバーに保存する。
 */
export function SettingsPage({
  githubOwners,
}: {
  githubOwners: GithubOwnerList;
}) {
  const appearanceId = useId();
  const themeId = useId();
  const accentId = useId();

  return (
    <Page
      title="設定"
      description="外観はこのブラウザに、GitHub の owner はファクトリーに保存されます。"
    >
      <section aria-labelledby={appearanceId} className="mt-9">
        <h2
          id={appearanceId}
          className="mb-1 text-[13px] font-semibold text-muted-foreground"
        >
          外観
        </h2>
        <SettingRow
          labelId={themeId}
          title="テーマ"
          description="「自動」は OS の設定に合わせます。"
        >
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
      <GithubOwnersSection
        owners={githubOwners.items}
        limit={githubOwners.limit}
      />
    </Page>
  );
}
