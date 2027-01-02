import type { SettingChange } from "@/shared/api-types";
import { countLimitHistoryLabels } from "@/shared/count-limit-text";
import { scheduledCheckHistoryText } from "@/shared/scheduled-check-text";
import { stageLimitHistoryLabels } from "@/shared/stage-limit-text";

// 値がないことの印。
const NONE = "—";

/**
 * ファクトリー全体の設定の項目名の、画面と同じ呼び名。
 *
 * 項目は、サーバーの `FactorySettings` のすべてである。テストが、サーバーの項目と突き合わせる。
 */
export const FACTORY_SETTING_LABELS: Readonly<Record<string, string>> = {
  autoRun: "自動進行",
  keepAwake: "スリープの防止",
  issueIntake: "Issue からの追加",
  pullRequestReview: "PR のレビュー",
  pullRequestReviewPosting: "レビューの投稿",
  reviewDraft: "レビューの投稿方法",
  reviewFindingFix: "指摘の自動修正",
  prePrReview: "PR 前のレビュー",
  mergedAudit: "マージした PR の監査",
  mcpDocumentApproval: "MCP の要件と設計の承認",
  mcpResultAnswers: "MCP の結果の確認と回答",
  mcpWorkRequests: "MCP の作業の依頼",
  mcpGithubWrites: "MCP の GitHub への書き込み",
  mcpWorkflowApproval: "MCP のワークフローの変更の承認",
  autoUpdate: "自動で更新する",
  autoUpdateIntervalHours: "自動の更新の間隔（時間、0は空けない）",
  timeLimitMinutes: "1回の実行の時間の上限（分）",
  budgetUsd: "1回の実行の金額の上限（米ドル）",
  usageThresholdPercent: "新しく着手しない使用率（5時間の枠、%）",
  weeklyUsageThresholdPercent: "新しく着手しない使用率（週の枠、%）",
  reviewBacklogLimit: "PR の確認待ちの上限",
  parallelRuns: "同時に進める実行の数",
  parallelWrites: "同じリポジトリで同時に PR を書く実行の数",
  parallelDockerRuns: "Docker を使う実行を同時に進める数",
  canceledWorkDays: "中止した作業を残す期間（日）",
  issueLabelPrefix: "Issue と PR のラベルの接頭辞",
  auditItemDestination: "提案のタスクの行き先",
  agentModel: "モデル（基本）",
  agentEffort: "effort（基本）",
  reviewEffort: "effort（レビュー）",
  planModel: "モデル（要件と設計）",
  reviewModel: "モデル（レビュー）",
  textModel: "モデル（PR の本文と回答）",
  readinessModel: "モデル（進め方の判断）",
  commitSignature: "コミットの署名",
  ...stageLimitHistoryLabels(),
  ...countLimitHistoryLabels(),
};

/** プロダクトの範囲の変更の `key` の呼び名。サーバーの `PRODUCT_CHANGE_KEYS` と突き合わせる。 */
export const PRODUCT_CHANGE_LABELS: Readonly<Record<string, string>> = {
  added: "追加",
  name: "名前",
  deleted: "削除",
  restored: "元に戻す",
  purged: "完全に削除",
  extension: "拡張リポジトリ",
  issueLabelPrefix: "ラベルの接頭辞",
  // 値なし(null)は、全体の設定に従うことである。
  timeLimitMinutes: "1回の実行の時間の上限（分）",
  budgetUsd: "1回の実行の金額の上限（米ドル）",
};

/** リポジトリの行の範囲の変更の `key` の呼び名。サーバーの `REPOSITORY_CHANGE_KEYS` と突き合わせる。 */
export const REPOSITORY_CHANGE_LABELS: Readonly<Record<string, string>> = {
  registered: "登録",
  removed: "外す",
  scheduledCheck: "点検",
};

/** 変えたものの範囲の呼び名。 */
export const SETTING_CHANGE_SCOPE_LABELS: Readonly<
  Record<SettingChange["scope"], string>
> = {
  factory: "ファクトリー",
  product: "プロダクト",
  repository: "リポジトリ",
};

/**
 * 設定を変えた入口の呼び名。
 *
 * `api` は、画面と CLI が通る。サーバーからは2つを見分けられないので、1つにまとめて書く。
 */
export const SETTING_CHANGE_ENTRY_LABELS: Readonly<
  Record<SettingChange["entry"], string>
> = {
  api: "API（画面か CLI）",
  mcp: "MCP",
  factory: "ファクトリー",
};

const KEY_LABELS: Readonly<
  Record<SettingChange["scope"], Readonly<Record<string, string>>>
> = {
  factory: FACTORY_SETTING_LABELS,
  product: PRODUCT_CHANGE_LABELS,
  repository: REPOSITORY_CHANGE_LABELS,
};

/**
 * 変えた設定の項目か、操作の名前を、呼び名にする。
 *
 * @param change 範囲と `key`。
 * @returns 呼び名。知らない `key` は、そのまま返す。
 */
export function settingChangeKeyText(
  change: Pick<SettingChange, "scope" | "key">,
): string {
  return (
    new Map(Object.entries(KEY_LABELS[change.scope])).get(change.key) ??
    change.key
  );
}

/**
 * 変えたものを、名前と範囲の1つの文字列にする。
 *
 * @param change 範囲と、変えた時点の名前。
 * @returns 「Blog（プロダクト）」の形。名前がなければ(ファクトリー全体の設定)、範囲だけを書く。
 */
export function settingChangeTargetText(
  change: Pick<SettingChange, "scope" | "targetLabel">,
): string {
  const scope = SETTING_CHANGE_SCOPE_LABELS[change.scope];
  return change.targetLabel === null
    ? scope
    : `${change.targetLabel}（${scope}）`;
}

/**
 * 変えた入口を、書く文字列にする。
 *
 * 「人」とは書かない。API の入口は、エージェントが直接呼んだ場合も含み、人が操作した証明ではないため。
 *
 * @param change 変えた入口。
 */
export function settingChangeEntryText(
  change: Pick<SettingChange, "entry">,
): string {
  return SETTING_CHANGE_ENTRY_LABELS[change.entry];
}

// 拡張リポジトリと、リポジトリの行と、提案のタスクの行き先の値が持つ、読む人に見せる名前の欄。
const NAME_FIELDS = ["fullName", "productName", "repository"];

/**
 * 設定の値を、書く文字列にする。
 *
 * 真偽は「入」と「切」にする。拡張リポジトリは名前、リポジトリの行は属するプロダクトの名前、提案のタスクの行き先は「プロダクトの名前 / リポジトリの名前」を書く(名前がない古い行はリポジトリの名前だけ)。
 * 点検の流し方は、認めたコマンドまでを1行に書く。
 *
 * @param value 変える前か後の値。ないときは null。
 */
export function settingValueText(value: SettingChange["before"]): string {
  if (value === null) return NONE;
  if (typeof value === "boolean") return value ? "有効" : "無効";
  if (typeof value === "object") {
    const scheduledCheck = scheduledCheckHistoryText(value);
    if (scheduledCheck !== undefined) return scheduledCheck;
    // 提案のタスクの行き先は、プロダクトの名前を添えて書く。同じリポジトリを登録したプロダクトが複数あっても、読み分けるため。
    // 名前を添える前に書いた行(`productName` がない)は、リポジトリの名前だけを書く。
    const { productName, repository } = value;
    if (productName !== undefined && repository !== undefined) {
      return `${productName} / ${repository}`;
    }
    for (const field of NAME_FIELDS) {
      const name = value[field];
      if (name !== undefined) return name;
    }
    return JSON.stringify(value);
  }
  return String(value);
}
