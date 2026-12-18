import type { LinkOptions } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Page } from "@/client/components/page";
import { PageTabs } from "@/client/components/page-tabs";

/** 設定の画面のページ。 */
export type SettingsView =
  "appearance" | "agent" | "github" | "notifications" | "mcp";

// タブの並び順。外観、エージェント、GitHub、通知、MCP の順にする。
const SETTINGS_TABS: readonly { view: SettingsView; label: string }[] = [
  { view: "appearance", label: "外観" },
  { view: "agent", label: "エージェント" },
  { view: "github", label: "GitHub" },
  { view: "notifications", label: "通知" },
  { view: "mcp", label: "MCP" },
];

/**
 * 設定の画面の枠。見出しとタブを持ち、開いているページの本文を `children` に描く。
 *
 * 5つのページをまたいで残るよう、5つのページの親のルートが描く。タブの下線が、作り直されずに滑って移るようにするため。
 * `view` は開いているページ、`links` はページごとの行き先(`linkOptions` で作る)である。
 * `children` は、開いているページの行(`SettingRow`)の並びである。
 * 最初の行は、上の線を引かない(`SettingRow`)。タブの下線と、2本並ぶため。そのため、行は同じ要素の直下に並べる。
 * `serverVersion` は、動いているサーバーの版を書いた1行である。どのページでも、行の並びの下の端に、控えめに出す。
 * 設定ではなく、行ではないので、線も名前も付けない。行の並びの後ろに置くので、行の位置は動かない。分からないとき(null)は、何も出さない。
 */
export function SettingsPage({
  view,
  links,
  serverVersion,
  children,
}: {
  view: SettingsView;
  links: Readonly<Record<SettingsView, LinkOptions>>;
  serverVersion: string | null;
  children: ReactNode;
}) {
  return (
    <Page
      title="設定"
      tabs={
        <PageTabs
          label="設定のページ"
          tabs={SETTINGS_TABS.map((tab) => ({
            label: tab.label,
            link: links[tab.view],
          }))}
          current={SETTINGS_TABS.findIndex((tab) => tab.view === view)}
        />
      }
    >
      {/* タブの下線から最初の行の文字までを、一覧(`pt-9`)と同じ広さにする。行の上の余白(py-6)の分を引く。 */}
      <div className="pt-3">{children}</div>
      {serverVersion !== null && (
        <p className="mt-10 text-xs text-muted-foreground tabular-nums">
          <span className="sr-only">版: </span>
          {serverVersion}
        </p>
      )}
    </Page>
  );
}
