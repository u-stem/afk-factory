import { SettingGroup } from "@/client/components/setting-group";
import { SwitchSettingRow } from "@/client/components/switch-setting-row";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { SettingsLoadFailed } from "@/client/features/factory/components/settings-load-failed";
import { useFactorySwitch } from "@/client/features/factory/hooks/use-factory-switch";

// 行ごとのフックは、ファクトリーの状態を読めたときだけ呼べるので、行を部品に分ける。
// 「要件と設計の承認」の行。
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

// 「結果の確認と回答」の行。
function ResultAnswersRow({ enabled }: { enabled: boolean }) {
  const answers = useFactorySwitch(
    "mcpResultAnswers",
    enabled,
    "結果の確認と回答を切り替えられませんでした。もう一度試してください。",
  );
  return (
    <SwitchSettingRow
      title="結果の確認と回答"
      description="エージェントが調査やレビューの結果を確認し、入力待ちに答えます。"
      checked={answers.checked}
      onCheckedChange={(next) => void answers.setChecked(next)}
    />
  );
}

// 「作業の依頼」の行。
function WorkRequestsRow({ enabled }: { enabled: boolean }) {
  const requests = useFactorySwitch(
    "mcpWorkRequests",
    enabled,
    "作業の依頼を切り替えられませんでした。もう一度試してください。",
  );
  return (
    <SwitchSettingRow
      title="作業の依頼"
      description="エージェントが修正、再レビュー、監査を依頼し、自動進行を始めます。"
      checked={requests.checked}
      onCheckedChange={(next) => void requests.setChecked(next)}
    />
  );
}

// 「GitHub への書き込み」の行。
function GithubWritesRow({ enabled }: { enabled: boolean }) {
  const writes = useFactorySwitch(
    "mcpGithubWrites",
    enabled,
    "GitHub への書き込みを切り替えられませんでした。もう一度試してください。",
  );
  return (
    <SwitchSettingRow
      title="GitHub への書き込み"
      description="エージェントが PR を閉じ、レビューを投稿し、残った Issue を閉じます。"
      checked={writes.checked}
      onCheckedChange={(next) => void writes.setChecked(next)}
    />
  );
}

// 「ワークフローの変更の承認」の行。
function WorkflowApprovalRow({ enabled }: { enabled: boolean }) {
  const approval = useFactorySwitch(
    "mcpWorkflowApproval",
    enabled,
    "ワークフローの変更の承認を切り替えられませんでした。もう一度試してください。",
  );
  return (
    <SwitchSettingRow
      title="ワークフローの変更の承認"
      description="エージェントが読んで、push を許可します。許可すると、変えた CI がマージの前に動きます。"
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
      <ResultAnswersRow enabled={factory.settings.mcpResultAnswers} />
      <WorkRequestsRow enabled={factory.settings.mcpWorkRequests} />
      <GithubWritesRow enabled={factory.settings.mcpGithubWrites} />
      <WorkflowApprovalRow enabled={factory.settings.mcpWorkflowApproval} />
    </SettingGroup>
  );
}
