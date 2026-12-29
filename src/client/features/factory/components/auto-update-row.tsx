import { SwitchSettingRow } from "@/client/components/switch-setting-row";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { autoUpdateUnavailableReason } from "@/client/features/factory/lib/update-text";

/**
 * 設定の画面の「全般」のページの、「自動で更新する」の行。「バージョン」の行の下に置く。
 *
 * 入れると、新しい版が出たときに、動いている作業の合間に、サーバーが更新を始める。
 * 保存の扱いは、ほかのスイッチと同じである(`useFactorySwitch`)。呼ぶ側が持つ。
 *
 * @param checked 今の入切。保存の結果を待たずに、押した値へ替える側が持つ。
 * @param update ファクトリーの状態の `update`。サービスとして動いていなければ、押せない見た目にする(`autoUpdateUnavailableReason`)。
 * @param onCheckedChange 押したときに、替えたい値を受け取る関数。
 */
export function AutoUpdateRow({
  checked,
  update,
  onCheckedChange,
}: {
  checked: boolean;
  update: Factory["update"];
  onCheckedChange: (next: boolean) => void;
}) {
  return (
    <SwitchSettingRow
      title="自動で更新する"
      description="新しいバージョンが出たら、作業の合間に更新します。更新中、サーバーは数秒から数分停止します。"
      checked={checked}
      onCheckedChange={onCheckedChange}
      unavailableReason={autoUpdateUnavailableReason(update)}
    />
  );
}
