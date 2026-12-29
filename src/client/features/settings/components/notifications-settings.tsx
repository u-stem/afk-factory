import { useId } from "react";

import { BulletItem, BulletList } from "@/client/components/bullet-list";
import { Phrases } from "@/client/components/phrases";
import { SettingGroup } from "@/client/components/setting-group";
import { SettingRow } from "@/client/components/setting-row";
import { SwitchSettingRow } from "@/client/components/switch-setting-row";
import type { NotificationsSwitch } from "@/client/hooks/use-notifications";
import { ATTENTION_CONDITIONS } from "@/shared/attention-text";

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

/** 「通知するとき」の行。通知する場面を、人の出番の種類ごとに並べる。 */
function ConditionsRow() {
  const titleId = useId();

  return (
    <SettingRow
      labelId={titleId}
      title="通知するとき"
      description="人が何かをしないと進まないときと、気づいてほしいことが起きたときだけ通知します。"
      layout="stack"
    >
      {/* 黒丸は、1行目(20px)の高さの中央に置く作り(`BulletList`)なので、文字は text-sm の枠に入れる。 */}
      <div className="text-sm text-pretty">
        <BulletList>
          {Object.values(ATTENTION_CONDITIONS).map((condition) => (
            <BulletItem key={condition}>
              <Phrases text={condition} />
            </BulletItem>
          ))}
        </BulletList>
      </div>
    </SettingRow>
  );
}

/**
 * 設定の画面の「通知」のページの本文。このブラウザで通知を受け取るスイッチと、通知する場面を置く。
 *
 * スイッチは、押したらすぐ保存する。入切は、このブラウザだけのもので、サーバーの設定ではない。
 * 入れるときは、ブラウザの許可の確認を出す(`useNotifications`)。
 * ブラウザが許可を拒否しているときと、通知の API がないときは、スイッチを押せない見た目にし、理由を下に添える。
 *
 * @param notifications 通知の入切。アプリの枠が持ち、コマンドパレットと共有する。通知の API がないブラウザでは undefined。
 */
export function NotificationsSettings({
  notifications,
}: {
  notifications: NotificationsSwitch | undefined;
}) {
  return (
    <SettingGroup>
      <SwitchSettingRow
        title="このブラウザで通知を受け取る"
        description="人の出番が来たら通知で知らせます。"
        checked={notifications?.checked ?? false}
        onCheckedChange={(next) => void notifications?.setChecked(next)}
        unavailableReason={unavailableReason(notifications)}
      />
      <ConditionsRow />
    </SettingGroup>
  );
}
