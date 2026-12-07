import {
  BellIcon,
  BellOffIcon,
  BotIcon,
  BotOffIcon,
  MonitorIcon,
  MonitorOffIcon,
} from "lucide-react";

import { SidebarMenu } from "@/client/components/ui/sidebar";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { FactoryToggleRow } from "@/client/features/factory/components/factory-toggle-row";
import type { FactorySwitch } from "@/client/features/factory/hooks/use-factory-switch";
import type { NotificationsSwitch } from "@/client/hooks/use-notifications";

/**
 * サイドバーのフッターの先頭に置く、「自動進行」と「スリープの防止」と「通知」の入切の行。
 *
 * 入切の行は、テーマの切替と同じ形の1つの行で、広げたサイドバー、畳んだサイドバー、スマホの引き出しのどれでも同じ。
 * 行には、押すと起きること(「自動進行を始める」「自動進行を止める」など)を、アイコンと文字で出す。色では伝えない。
 * 畳んだときは、同じ文をツールチップが伝える。
 * 「スリープの防止」の行は「自動進行」の行の下に、「通知」の行は、さらにその下に置く。
 * ファクトリーの状態の知らせは、ここではなく、本文の上端に置く(`FactoryNotice`)。
 * 「通知」の行だけは、このブラウザの入切で、サーバーの設定ではない。通知の API がないブラウザでは、出さない。
 * ファクトリーを読めていなければ、何も出さない。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 * @param autoRun 「自動進行」の入切。アプリの枠が持ち、コマンドパレットと共有する。
 * @param keepAwake 「スリープの防止」の入切。アプリの枠が持ち、コマンドパレットと共有する。
 * @param notifications 「通知」の入切。アプリの枠が持ち、コマンドパレットと共有する。通知の API がないブラウザでは undefined。
 */
export function FactoryControls({
  factory,
  autoRun,
  keepAwake,
  notifications,
}: {
  factory: Factory | null;
  autoRun: FactorySwitch;
  keepAwake: FactorySwitch;
  notifications: NotificationsSwitch | undefined;
}) {
  if (factory === null) return null;
  // 行には、押すと起きることを出す。入のときは止めるための行になる。
  // 行どうしの間隔は、フッターの行どうしの間隔(gap-2)にそろえる。
  return (
    <SidebarMenu className="gap-2">
      <FactoryToggleRow
        label={autoRun.checked ? "自動進行を止める" : "自動進行を始める"}
        checked={autoRun.checked}
        icon={autoRun.checked ? BotOffIcon : BotIcon}
        onPress={() => void autoRun.setChecked(!autoRun.checked)}
      />
      <FactoryToggleRow
        label={
          keepAwake.checked ? "スリープを有効にする" : "スリープを無効にする"
        }
        checked={keepAwake.checked}
        icon={keepAwake.checked ? MonitorOffIcon : MonitorIcon}
        onPress={() => void keepAwake.setChecked(!keepAwake.checked)}
      />
      {notifications !== undefined && (
        <FactoryToggleRow
          label={
            notifications.checked ? "通知を無効にする" : "通知を有効にする"
          }
          checked={notifications.checked}
          icon={notifications.checked ? BellOffIcon : BellIcon}
          onPress={() => void notifications.setChecked(!notifications.checked)}
        />
      )}
    </SidebarMenu>
  );
}
