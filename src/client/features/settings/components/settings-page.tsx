import type { LinkOptions } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Page } from "@/client/components/page";
import { PageTabs } from "@/client/components/page-tabs";
import { MacOnlyNote, useOnPhone } from "@/client/components/phone-mode";
import { useMenuFrame } from "@/client/hooks/use-menu-frame";

/** 設定の画面のページ。タブの並びも、この順である。 */
export const SETTINGS_VIEWS = [
  "general",
  "agent",
  "github",
  "notifications",
  "mcp",
  "devices",
] as const;

/** 設定の画面のページの1つ。 */
export type SettingsView = (typeof SETTINGS_VIEWS)[number];

const LABELS: Readonly<Record<SettingsView, string>> = {
  general: "全般",
  agent: "エージェント",
  github: "GitHub",
  notifications: "通知",
  mcp: "MCP",
  devices: "デバイス",
};

/**
 * 設定の画面の枠。見出しとタブを持ち、開いているページの本文を `children` に描く。
 *
 * ページをまたいで残るよう、すべてのページの親のルートが描く。タブの下線が、作り直されずに滑って移るようにするため。
 * `view` は開いているページ、`links` はページごとの行き先(`linkOptions` で作る)である。
 * `children` は、開いているページの行(`SettingRow`)の並びである。
 * デバイスで変えられるのは「全般」だけなので、タブを出さず、ほかの設定がどこにあるかを添える。
 * 最初の行は、上の線を引かない(`SettingRow`)。タブの下線と、2本並ぶため。そのため、行は同じ要素の直下に並べる。
 */
export function SettingsPage({
  view,
  links,
  children,
}: {
  view: SettingsView;
  links: Readonly<Record<SettingsView, LinkOptions>>;
  children: ReactNode;
}) {
  const onPhone = useOnPhone();
  const frame = useMenuFrame();
  return (
    <Page
      {...frame}
      title="設定"
      tabs={
        onPhone ? undefined : (
          <PageTabs
            label="設定のページ"
            tabs={SETTINGS_VIEWS.map((each) => ({
              label: LABELS[each],
              link: links[each],
            }))}
            current={SETTINGS_VIEWS.indexOf(view)}
          />
        )
      }
    >
      <MacOnlyNote text="ほかの設定を変えられるのは、Mac の画面だけです。" />
      {/* タブの下線から最初の行の文字までを、一覧(`pt-9`)と同じ広さにする。行の上の余白(py-6)の分を引く。 */}
      <div className="pt-3">{children}</div>
    </Page>
  );
}
