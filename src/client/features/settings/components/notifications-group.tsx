import { NotificationTimingLink } from "@/client/components/notification-timing-link";
import { SettingGroup } from "@/client/components/setting-group";
import { SwitchSettingRow } from "@/client/components/switch-setting-row";
import type { NotificationsSwitch } from "@/client/hooks/use-notifications";

// ブラウザが通知を拒否しているときと、通知の API がないときの理由。スイッチは、押せない見た目になる。
const BLOCKED_REASON =
  "Chrome がこのサイトの通知をブロックしています。アドレスバーの左にあるボタンから通知を許可してください。";
const UNSUPPORTED_REASON = "このブラウザは通知に対応していません。";

function unavailableReason(
  notifications: NotificationsSwitch | undefined,
): string | undefined {
  if (notifications === undefined) return UNSUPPORTED_REASON;
  return notifications.blocked ? BLOCKED_REASON : undefined;
}

/**
 * 設定の画面の「全般」のページの「通知」のまとまり。このブラウザで通知を受け取るスイッチを置く。
 *
 * スイッチは、押したらすぐ保存する。入切は、このブラウザだけのもので、サーバーの設定ではない。
 * 入れるときは、ブラウザの許可の確認を出す(`useNotifications`)。
 * ブラウザが許可を拒否しているときと、通知の API がないときは、スイッチを押せない見た目にし、理由を下に添える。
 *
 * @param notifications 通知の入切。アプリの枠が持ち、コマンドパレットと共有する。通知の API がないブラウザでは undefined。
 */
export function NotificationsGroup({
  notifications,
}: {
  notifications: NotificationsSwitch | undefined;
}) {
  return (
    <SettingGroup title="通知">
      <SwitchSettingRow
        title="このブラウザで通知を受け取る"
        description="人の出番が来たら通知で知らせます。"
        note={<NotificationTimingLink />}
        checked={notifications?.checked ?? false}
        onCheckedChange={(next) => void notifications?.setChecked(next)}
        unavailableReason={unavailableReason(notifications)}
      />
    </SettingGroup>
  );
}
