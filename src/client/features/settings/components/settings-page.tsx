import type { ReactNode } from "react";

import { Page } from "@/client/components/page";
import { MacOnlyNote, useOnPhone } from "@/client/components/phone-mode";
import {
  SETTING_COLUMN,
  SettingHeadingLevel,
} from "@/client/components/setting-group";
import {
  type SettingsLinks,
  SettingsNav,
  SettingsNavSelect,
} from "@/client/features/settings/components/settings-nav";
import {
  SETTINGS_LABELS,
  type SettingsView,
} from "@/client/features/settings/lib/settings-pages";
import { useMenuFrame } from "@/client/hooks/use-menu-frame";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { cn } from "@/client/lib/utils";

/**
 * 設定の画面の、ページの枠。左に目次を置き、右に開いているページの本文(`children`)を描く。
 *
 * ページをまたいで残るよう、すべてのページの親のルートが描く。
 * 左の列が入らない幅では、目次を、本文の上の選択欄にする。
 * スマホの幅では、目次は別の画面(`SettingsListPage`)にあるので、見出しをページの名前にして、「設定」へ戻る矢印を置く。
 * 登録したデバイスで変えられるのは「全般」だけなので、目次を出さず、ほかの設定がどこにあるかを添える。
 * 幅が変わっても本文を作り直さないよう、要素の並びは、どの幅でも同じにする。打ちかけの文字が消えないためである。
 *
 * @param view 開いているページ。
 * @param links ページごとの行き先。
 * @param children 開いているページの、行のまとまり(`SettingGroup`)の並び。
 */
export function SettingsPage({
  view,
  links,
  children,
}: {
  view: SettingsView;
  links: SettingsLinks;
  children: ReactNode;
}) {
  const onDevice = useOnPhone();
  const phoneWidth = usePhoneWidth();
  const menuFrame = useMenuFrame();
  const showsNav = !onDevice && !phoneWidth;
  const label = SETTINGS_LABELS[view];
  const frame =
    onDevice || !phoneWidth
      ? { ...menuFrame, title: "設定" }
      : {
          title: label,
          back: { title: "設定", href: "/settings" },
          pinsHeader: true,
        };
  return (
    <Page {...frame}>
      <MacOnlyNote text="ほかの設定を変えられるのは、Mac の画面だけです。" />
      <div
        className={cn(
          "pt-8",
          showsNav &&
            "@3xl:grid @3xl:grid-cols-[10.5rem_minmax(0,1fr)] @3xl:gap-x-10",
        )}
      >
        {showsNav && (
          <div>
            <SettingsNavSelect
              view={view}
              links={links}
              className="mb-8 @3xl:hidden"
            />
            {/* 文字の左端を、見出しにそろえる。地は、その分だけ左へはみ出す。 */}
            <SettingsNav
              view={view}
              links={links}
              className="sticky top-6 -ml-2.5 hidden @3xl:block"
            />
          </div>
        )}
        <div className={SETTING_COLUMN}>
          {showsNav && (
            // 選択欄が出る幅では、名前が、すぐ上の選択欄に見えている。
            <h2 className="mb-6 text-xl font-bold @max-3xl:sr-only">{label}</h2>
          )}
          {/* ページの名前が見出しに出ない幅では、箱の見出しが、画面の見出しのすぐ下に来る。 */}
          <SettingHeadingLevel value={showsNav ? 3 : 2}>
            {children}
          </SettingHeadingLevel>
        </div>
      </div>
    </Page>
  );
}
