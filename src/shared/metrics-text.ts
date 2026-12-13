import type { Metrics } from "@/shared/api-types";
import { REVIEW_FINDING_LABEL_TEXT } from "@/shared/review-report-text";

/**
 * 期間の数字の名前。`afkctl metrics` と、画面の「統計」が、同じ数字を同じ名前で呼ぶために、ここに1つだけ持つ。
 *
 * どの数字を、どの期間に、どう数えるかの SSOT は `docs/guide/metrics.md` にある。ここは名前だけを持つ。
 * 画面だけが使う言葉(節の見出し、凡例など)は、ここに置かない。
 */
export const METRIC_LABELS = {
  pullRequestCount: "PR の件数",
  mergedCount: "マージした",
  closedCount: "閉じた",
  mergedUntouched: "人の手を入れずにマージ",
  mergedWithoutHumanCommits: "人がコミットを足さずにマージ",
  revertedMerges: "マージ後に revert された割合",
  postMergeCiFailures: "マージ後の CI が失敗した割合",
  laterDefects: "後から不具合が見つかった割合",
  averageFixCount: "直しの回数の平均",
  stoppedRuns: "止まった割合",
  retryCount: "やり直した回数",
  medianMsToPullRequest: "登録から PR までの時間の中央値",
  medianMsInReview: "確認待ちの時間の中央値",
  costUsdPerMerge: "マージ1件あたりの費用",
  activeMsPerMerge: "マージ1件あたりの動いていた時間",
} as const;

/**
 * レビューの数字のうち、`afkctl metrics` と画面の「統計」が、同じ名前で呼ぶものの名前。
 *
 * 画面だけが使う名前(内訳の行など)は、画面の側(`src/client/features/stats/lib/review-labels.ts`)が持つ。
 * `afkctl metrics` だけが使う、字下げした内訳の短い名前は、`src/cli/render/metrics.ts` が持つ。
 */
export const REVIEW_METRIC_LABELS = {
  count: "レビューの回数",
  costUsdPerReview: "レビュー1回あたりの費用",
  activeMsPerReview: "レビュー1回あたりの動いていた時間",
  findingTotal: "指摘の件数",
  withoutFindings: "指摘のないレビューの割合",
  findingHandedOffCount: "元の項目に渡した指摘",
} as const;

/**
 * `must` の指摘が1件以上あったレビューの割合の名前を作る。
 * `afkctl metrics` と画面の「統計」が、同じ名前で呼ぶ。
 *
 * @returns 行の名前。
 */
export function reviewWithMustLabel(): string {
  return `${REVIEW_FINDING_LABEL_TEXT.must} のあるレビューの割合`;
}

/** 閉じた PR のうち、閉じた理由をまだ選んでいないものの名前。選んだ理由の名前は `CLOSE_REASON_LABELS` にある。 */
export const CLOSE_REASON_UNSET_LABEL = "まだ選んでいない";

/**
 * 閉じた PR の、理由ごとの数の行の名前を作る。
 * `afkctl metrics` と画面の「統計」が、同じ名前で呼ぶ。
 *
 * @param reasonLabel 理由の表示名。選んだ理由は `CLOSE_REASON_LABELS`、選んでいないものは `CLOSE_REASON_UNSET_LABEL` にある。
 * @returns 行の名前。
 */
export function closeReasonRowLabel(reasonLabel: string): string {
  return `閉じた理由: ${reasonLabel}`;
}

/** 出せない数字の印。 */
export const METRIC_NONE_TEXT = "—";

type ChangeBreakdown = Metrics["byChange"];

/** 変更の大きさの区分の鍵。 */
export type ChangeSizeKey = keyof ChangeBreakdown["reviews"]["bySize"];

/** 人の確認が要る変更の印の有無の区分の鍵。 */
export type ChangeFlagGroupKey =
  keyof ChangeBreakdown["pullRequests"]["byFlag"];

/** 人の確認が要る変更の印の種類。 */
export type ChangeFlagKind =
  keyof ChangeBreakdown["pullRequests"]["byFlagKind"];

/**
 * 変更の大きさの区分の並び。小さい順で、最後が記録のないもの。
 *
 * サーバーの `CHANGE_SIZE_KEYS`(`src/server/domain/change-size.ts`)を写したものである。
 * 値と順の SSOT はサーバー側にあり、ここは同じ値を同じ順で持つ。テストが、サーバーの並びと突き合わせる。
 */
export const CHANGE_SIZE_KEYS: readonly ChangeSizeKey[] = [
  "under_50",
  "50_to_199",
  "200_to_499",
  "500_or_more",
  "unrecorded",
];

/** 変更の大きさの区分の表示名。境界の SSOT は、サーバーの `change-size.ts` と `docs/guide/metrics.md` にある。 */
export const CHANGE_SIZE_LABELS = {
  under_50: "50行未満",
  "50_to_199": "50〜199行",
  "200_to_499": "200〜499行",
  "500_or_more": "500行以上",
  unrecorded: "記録なし",
} as const satisfies Record<ChangeSizeKey, string>;

/**
 * 印の有無の区分の並び。サーバーの `CHANGE_FLAG_GROUP_KEYS` を同じ順で写したもの。
 * 要約の記録がないものが最後に来る。
 */
export const CHANGE_FLAG_GROUP_KEYS: readonly ChangeFlagGroupKey[] = [
  "flagged",
  "unflagged",
  "unrecorded",
];

/** 印の有無の区分の表示名。「確認が要る変更」の見出しの下の行の名前になる。 */
export const CHANGE_FLAG_GROUP_LABELS = {
  flagged: "あり",
  unflagged: "なし",
  unrecorded: "記録なし",
} as const satisfies Record<ChangeFlagGroupKey, string>;

/**
 * 区分の表の見出し。`afkctl metrics` と画面の「統計」の「変更」のタブが、同じ名前で呼ぶ。
 *
 * 括弧の中は、何を数えた表かを言う。PR の表とレビューの表は、数える対象も列も違う。
 */
export const CHANGE_TABLE_TITLES = {
  pullRequestSize: "変更の大きさ（PR）",
  pullRequestFlag: "変更の印（PR）",
  reviewSize: "変更の大きさ（レビュー）",
} as const;

/**
 * 印の種類の並び。サーバーの `REVIEW_FLAG_KINDS`(`src/server/domain/review-flags.ts`)を同じ順で写したもの。
 * 値と順の SSOT はサーバー側にある。テストが、サーバーの並びと突き合わせる。
 */
export const CHANGE_FLAG_KINDS: readonly ChangeFlagKind[] = [
  "agent_instructions",
  "claude_settings",
  "mcp_config",
  "factory_config",
  "test_deleted",
  "tooling_config",
  "dependencies",
  "deploy_config",
  "migrations",
  "protected_paths",
  "ci_files",
  "closing_reference",
  "unread_commits",
];

/**
 * 印の種類の短い名前。表の行の名前に使う。
 *
 * 人に見せる理由の文(PR の本文などに出す文)は、サーバーが種類から決める。ここは、狭い表のための名前だけを持つ。
 */
export const CHANGE_FLAG_KIND_LABELS = {
  agent_instructions: "エージェント指示",
  claude_settings: "Claude 設定",
  mcp_config: "MCP 設定",
  factory_config: "ファクトリー設定",
  test_deleted: "テスト削除",
  tooling_config: "ツール設定",
  dependencies: "依存",
  deploy_config: "デプロイ設定",
  migrations: "マイグレーション",
  protected_paths: "保護パス",
  ci_files: "CI",
  closing_reference: "閉じる語",
  unread_commits: "未読コミット",
} as const satisfies Record<ChangeFlagKind, string>;
