import { SwitchSettingRow } from "@/client/components/switch-setting-row";
import { usePhoneNotifications } from "@/client/features/phones/hooks/use-phone-notifications";

/** デバイスの設定の画面の、通知の行。送るのは Mac なので、画面を閉じていても届く。 */
export function PhoneNotificationsRow() {
  const { checked, setChecked, unavailableReason } = usePhoneNotifications();
  return (
    <SwitchSettingRow
      title="このデバイスで通知を受け取る"
      description="人の出番が来たら知らせます。Mac の画面を使っている間は送りません。"
      checked={checked}
      onCheckedChange={(next) => void setChecked(next)}
      unavailableReason={unavailableReason}
    />
  );
}
