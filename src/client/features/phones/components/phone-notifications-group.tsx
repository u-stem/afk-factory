import { NotificationTimingLink } from "@/client/components/notification-timing-link";
import { SettingGroup } from "@/client/components/setting-group";
import { SwitchSettingRow } from "@/client/components/switch-setting-row";
import { usePhoneNotifications } from "@/client/features/phones/hooks/use-phone-notifications";

/** デバイスの設定の画面の「通知」のまとまり。送るのは Mac なので、画面を閉じていても届く。 */
export function PhoneNotificationsGroup() {
  const { checked, setChecked, unavailableReason } = usePhoneNotifications();
  return (
    <SettingGroup title="通知">
      <SwitchSettingRow
        title="このデバイスで通知を受け取る"
        description="対応が必要になったら通知します。Mac の画面を使っている間は送りません。"
        note={<NotificationTimingLink />}
        checked={checked}
        onCheckedChange={(next) => void setChecked(next)}
        unavailableReason={unavailableReason}
      />
    </SettingGroup>
  );
}
