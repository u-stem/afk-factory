import { SettingGroup } from "@/client/components/setting-group";
import { SwitchSettingRow } from "@/client/components/switch-setting-row";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { SettingsLoadFailed } from "@/client/features/factory/components/settings-load-failed";
import { useFactorySwitch } from "@/client/features/factory/hooks/use-factory-switch";

// 「要件と設計の承認」の行。フックは、ファクトリーの状態を読めたときだけ呼べるので、行を部品に分ける。
function DocumentApprovalRow({ enabled }: { enabled: boolean }) {
  const approval = useFactorySwitch(
    "mcpDocumentApproval",
    enabled,
    "要件と設計の承認を切り替えられませんでした。もう一度試してください。",
  );
  return (
    <SwitchSettingRow
      title="要件と設計の承認"
      description="エージェントが読んで、承認するか、やり直しを依頼します。再発防止のタスクの承認も含みます。"
      checked={approval.checked}
      onCheckedChange={(next) => void approval.setChecked(next)}
    />
  );
}

/**
 * 設定の画面の「MCP」のページの、「任せる操作」の箱。MCP で接続したエージェントに任せる操作の入切を置く。
 *
 * `factory` は、ルートの loader が読んだファクトリーの状態。
 * 一度も読めていなければ(null)、箱の代わりに、読めなかったことと再読み込みのボタンを出す。
 */
export function McpDelegationGroup({ factory }: { factory: Factory | null }) {
  return factory === null ? (
    <SettingsLoadFailed message="MCP の設定を読めませんでした。" />
  ) : (
    <SettingGroup title="任せる操作">
      <DocumentApprovalRow enabled={factory.settings.mcpDocumentApproval} />
    </SettingGroup>
  );
}
