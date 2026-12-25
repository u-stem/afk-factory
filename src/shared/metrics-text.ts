import type { Metrics } from "@/shared/api-types";
import { REVIEW_FINDING_LABEL_TEXT } from "@/shared/review-report-text";
import { RISK_TIER_LABELS } from "@/shared/risk-tier-text";

/**
 * 期間の数字の名前。`afkctl metrics` と、画面の「統計」が、同じ数字を同じ名前で呼ぶために、ここに1つだけ持つ。
 *
 * どの数字を、どの期間に、どう数えるかの SSOT は `docs/reference/metrics.md` にある。ここは名前だけを持つ。
 * 画面だけが使う言葉(節の見出し、凡例など)は、ここに置かない。
 */
export const METRIC_LABELS = {
  pullRequestCount: "PR の件数",
  mergedCount: "マージした",
  closedCount: "閉じた",
  mergedUntouched: "人の手を入れずにマージ",
  mergedWithoutHumanCommits: "人がコミットを足さずにマージ",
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

/** 危険度の区分の鍵。 */
export type ChangeRiskKey = keyof ChangeBreakdown["pullRequests"]["byRisk"];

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

/** 変更の大きさの区分の表示名。境界の SSOT は、サーバーの `change-size.ts` と `docs/reference/metrics.md` にある。 */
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
 * 危険度の区分の並び。低い順で、最後が記録のないもの。
 *
 * サーバーの `RISK_GROUP_KEYS`(`src/server/domain/risk-tier.ts`)を写したものである。テストが、サーバーの並びと突き合わせる。
 */
export const CHANGE_RISK_KEYS: readonly ChangeRiskKey[] = [
  "low",
  "medium",
  "high",
  "unrecorded",
];

/** 危険度の区分の表示名。段階の語は、画面のほかの場所と同じである(`RISK_TIER_LABELS`)。 */
export const CHANGE_RISK_LABELS = {
  ...RISK_TIER_LABELS,
  unrecorded: CHANGE_SIZE_LABELS.unrecorded,
} as const satisfies Record<ChangeRiskKey, string>;

/**
 * 区分の表の見出し。`afkctl metrics` と画面の「統計」の「変更」のタブが、同じ名前で呼ぶ。
 *
 * 括弧の中は、何を数えた表かを言う。PR の表とレビューの表は、数える対象も列も違う。
 */
export const CHANGE_TABLE_TITLES = {
  pullRequestSize: "変更の大きさ（PR）",
  pullRequestFlag: "変更の印（PR）",
  pullRequestRisk: "危険度（PR）",
  reviewSize: "変更の大きさ（レビュー）",
  prePrResult: "PR 前のレビューの結果（PR）",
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
  "test_changed",
  "test_skipped",
  "test_unread",
  "tooling_config",
  "dependencies",
  "deploy_config",
  "infra_config",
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
  test_changed: "テスト変更",
  test_skipped: "テスト飛ばし",
  test_unread: "テスト未確認",
  tooling_config: "ツール設定",
  dependencies: "依存",
  deploy_config: "デプロイ設定",
  infra_config: "インフラ定義",
  migrations: "マイグレーション",
  protected_paths: "保護パス",
  ci_files: "CI",
  closing_reference: "閉じる語",
  unread_commits: "未読コミット",
} as const satisfies Record<ChangeFlagKind, string>;

type PrePrReviewMetrics = Metrics["prePrReviews"];

/** PR 前のレビューの結果の区分の鍵。 */
export type PrePrResultKey = keyof PrePrReviewMetrics["byResult"];

/**
 * PR 前のレビューの結果の区分の並び。サーバーの `PRE_PR_RESULT_KEYS`(`src/server/domain/metrics.ts`)を同じ順で写したもの。
 * 値と順の SSOT はサーバー側にある。テストが、サーバーの並びと突き合わせる。
 */
export const PRE_PR_RESULT_KEYS: readonly PrePrResultKey[] = [
  "with_must",
  "without_must",
  "not_reviewed",
];

/**
 * PR 前のレビューの結果の区分の表示名。`afkctl metrics` と画面の「変更」のタブが、同じ名前で呼ぶ。
 *
 * どの名前も、その行だけで意味が通るよう、何があったかを含める。表の見出し(`CHANGE_TABLE_TITLES.prePrResult`)が、PR 前のレビューの結果で分けた表だと言う。
 * 「レビューなし」には、レビューを終えられなかったものと、見送ったものと、`must` の有無を言えなかったものも入る(`docs/reference/metrics.md`)。
 */
export const PRE_PR_RESULT_LABELS = {
  with_must: `${REVIEW_FINDING_LABEL_TEXT.must} の指摘あり`,
  without_must: `${REVIEW_FINDING_LABEL_TEXT.must} の指摘なし`,
  not_reviewed: "レビューなし",
} as const satisfies Record<PrePrResultKey, string>;

type PrePrFailureReason = keyof PrePrReviewMetrics["failureReasonCounts"];
type PrePrSkipReason = keyof PrePrReviewMetrics["skipReasonCounts"];

/**
 * PR 前のレビューを終えられなかった理由の並び。サーバーの `PRE_PR_REVIEW_FAILURE_REASONS`(`src/server/domain/pre-pr-review.ts`)を同じ順で写したもの。
 * 値と順の SSOT はサーバー側にある。テストが、サーバーの並びと突き合わせる。
 */
export const PRE_PR_FAILURE_REASONS: readonly PrePrFailureReason[] = [
  "diff_unreadable",
  "budget_cap",
  "time_cap",
  "run_limit",
  "extension_mismatch",
  "agent_error",
  "no_report",
  "unreadable_record",
];

/**
 * PR 前のレビューを見送った理由の並び。サーバーの `PRE_PR_REVIEW_SKIP_REASONS` を同じ順で写したもの。
 * 値と順の SSOT はサーバー側にある。テストが、サーバーの並びと突き合わせる。
 */
export const PRE_PR_SKIP_REASONS: readonly PrePrSkipReason[] = [
  "empty_diff",
  "budget_short",
  "time_short",
];

/**
 * PR 前のレビューの、終えられなかった理由と見送った理由の短い名前。
 *
 * 実行の画面が出す、1文の理由(`src/shared/pre-pr-review-text.ts`)とは別である。ここは、行の名前の後ろに続けるための、名詞の句である。
 * 値が増えたら、型検査が名前を足すまで通らない。
 */
export const PRE_PR_REASON_LABELS = {
  empty_diff: "差分が空",
  budget_short: "実行の金額の残りが足りない",
  time_short: "実行の時間の残りが足りない",
  diff_unreadable: "差分を読めない",
  budget_cap: "レビューの金額の上限",
  time_cap: "レビューの時間の上限",
  run_limit: "実行の上限",
  extension_mismatch: "拡張の変更",
  agent_error: "エージェントの失敗",
  no_report: "報告が得られない",
  unreadable_record: "記録を読み込めない",
} as const satisfies Record<PrePrFailureReason | PrePrSkipReason, string>;

/**
 * PR 前のレビューの、理由ごとの件数の行の名前を作る。
 * `afkctl metrics` と画面の「統計」が、同じ名前で呼ぶ。
 *
 * @param outcome 理由の種類。終えられなかった(`failed`)か、見送った(`skipped`)。
 * @param reason 理由。
 * @returns 行の名前。
 */
export function prePrReasonRowLabel(
  outcome: "failed" | "skipped",
  reason: PrePrFailureReason | PrePrSkipReason,
): string {
  const name = outcome === "failed" ? "終えられなかった理由" : "見送った理由";
  return `${name}: ${PRE_PR_REASON_LABELS[reason]}`;
}

/**
 * PR 前のレビューの数字の名前。`afkctl metrics` と画面の「統計」が、同じ名前で呼ぶ。
 *
 * どの名前も、その行だけで意味が通るよう、「PR 前のレビュー」を含める。割合の名前に「割合」は付けない。値の形が、割合だと言うため。
 * 数字の意味と数え方は `docs/reference/metrics.md` の「PR 前のレビュー」にある。
 */
export const PRE_PR_REVIEW_METRIC_LABELS = {
  reviewed: "PR 前にレビューした",
  failed: "PR 前のレビューを終えられなかった",
  skipped: "PR 前のレビューを見送った",
  costUsdPerReview: "PR 前のレビュー1回あたりの費用",
  findingTotal: "PR 前の指摘の件数",
  findingBase: "PR 前の指摘を数えたレビュー",
  withoutFindings: "PR 前の指摘のないレビュー",
  pairCount: "PR 前と PR 後の両方をレビューした PR",
} as const;

/**
 * `must` の指摘が1件以上あった、PR 前のレビューの名前を作る。
 *
 * @returns 行の名前。
 */
export function prePrReviewWithMustLabel(): string {
  return `PR 前の ${REVIEW_FINDING_LABEL_TEXT.must} のあるレビュー`;
}

/**
 * PR 前のレビューの、指摘の印ごとの件数の行の名前を作る(「PR 前の MUST の指摘」)。
 *
 * @param label 指摘の印。
 * @returns 行の名前。
 */
export function prePrReviewFindingLabel(
  label: keyof typeof REVIEW_FINDING_LABEL_TEXT,
): string {
  return `PR 前の ${REVIEW_FINDING_LABEL_TEXT[label]} の指摘`;
}

type PrePrAgreementCell = Exclude<
  keyof PrePrReviewMetrics["agreement"],
  "pairCount"
>;

/**
 * PR 前と PR 後のレビューの突き合わせの、4つの行。並びと名前を、ここに1つだけ持つ。
 *
 * `cell` は、数字(`agreement`)の鍵である。`afkctl metrics` の表は、行と列の見出しで言い、画面は `label` を行の名前にする。
 * PR 後のレビューは、PR を作った後に、ラベルを付けて頼んだレビューである。どの名前も、その行だけで意味が通る。
 */
export const PRE_PR_AGREEMENT_ROWS = [
  {
    cell: "bothMust",
    label: `PR 前も PR 後も ${REVIEW_FINDING_LABEL_TEXT.must} あり`,
  },
  {
    cell: "preOnlyMust",
    label: `PR 前だけ ${REVIEW_FINDING_LABEL_TEXT.must} あり`,
  },
  {
    cell: "postOnlyMust",
    label: `PR 後だけ ${REVIEW_FINDING_LABEL_TEXT.must} あり`,
  },
  {
    cell: "neitherMust",
    label: `PR 前も PR 後も ${REVIEW_FINDING_LABEL_TEXT.must} なし`,
  },
] as const satisfies readonly {
  readonly cell: PrePrAgreementCell;
  readonly label: string;
}[];

/**
 * モデルごとの呼び出しの表の言葉。`afkctl metrics` と画面の「モデル」のタブが、同じ言葉を使う。
 *
 * 数字の意味と数え方は `docs/reference/metrics.md` の「モデルごとの呼び出し」にある。
 */
export const MODEL_CALL_TEXT = {
  /** 表の見出し。 */
  title: "モデルごとの呼び出し",
  /** 行の名前の列の見出し。 */
  model: "モデル",
  /** 実際に使われた effort の列の見出し。 */
  effort: "effort",
  requests: "呼び出し",
  failures: "失敗",
  costUsd: "費用",
  /** モデルの名前を知らせなかった呼び出しの行の名前。 */
  unnamed: "モデル名なし",
  /** effort の記録がない呼び出しの行の、effort の列の値。 */
  effortUnrecorded: "記録なし",
} as const;

/**
 * 記録が届いた起動の数の文を作る。表の下に1行で出す。
 * 記録は欠けることがあるので、表の数字が、期間のすべての起動のものではないと言う。
 *
 * @param launches 期間の中に始めた起動の数。
 * @param launchesWithRecords そのうち、記録が届いた起動の数。
 * @returns 文。
 */
export function modelCallCoverageText(
  launches: number,
  launchesWithRecords: number,
): string {
  return `記録が届いた起動 ${launchesWithRecords} / ${launches}`;
}

/**
 * 表の代わりに出す文を作る。表に出す行がないときだけ使う。
 *
 * @param launches 期間の中に始めた起動の数。
 * @returns 起動がなければ、そう言う文。あれば、記録が届いていないと言う文。
 */
export function modelCallEmptyText(launches: number): string {
  return launches === 0
    ? "この期間に、起動はありません。"
    : `この期間の起動${launches}件に、記録は届いていません。`;
}

/**
 * 行の上限を超えて、1つにまとめた、モデルと effort の組の行の名前を作る。
 * `afkctl metrics` と画面の「モデル」のタブが、同じ名前で呼ぶ。
 *
 * @param groups まとめた組の数。
 * @returns 行の名前。
 */
export function modelCallOthersLabel(groups: number): string {
  return `そのほか${groups}件`;
}

/** 観点ごとの数字の、行の鍵。監査だけが使う `none`(どの観点にも当たらない)も含む。 */
type AspectRowKey = keyof Metrics["byAspect"]["audits"]["findings"];

/**
 * 観点ごとの数字の行。`afkctl metrics` が、この順に並べる。
 *
 * 順は、サーバーの `AUDIT_ASPECT_KEYS`(`src/server/domain/metrics-aspects.ts`)と同じである。テストが突き合わせる。
 * 観点の ID は、レビューの頼みと監査の指摘に書かせる値なので、名前と一緒に出す。
 */
export const ASPECT_ROWS = [
  { key: "acceptance", label: "acceptance（受け入れる人）" },
  { key: "impact", label: "impact（今ある機能を守る人）" },
  { key: "design", label: "design（設計した人）" },
  { key: "ui", label: "ui（使う人）" },
  { key: "security", label: "security（攻撃する人）" },
  { key: "migration", label: "migration（切り替える人）" },
  { key: "interface", label: "interface（つなぐ相手）" },
  { key: "operation", label: "operation（運用する人）" },
  { key: "none", label: "どれにも当たらない" },
  { key: "unrecorded", label: "記録なし" },
] as const satisfies readonly { key: AspectRowKey; label: string }[];

/** 観点ごとの数字の節の、見出しと説明。`afkctl metrics` だけが出す。 */
export const ASPECT_TEXT = {
  title: "観点",
  /** 表の列の読み方。「PR 前」と「PR 後」は、指摘の数ではない。 */
  note: "「PR 前」と「PR 後」は、その観点を見させたレビューの数です。",
} as const;

// 内訳の1行に並べる観点の数。3桁の数でも、80桁に収まる。
const DROPPED_PER_LINE = 3;

/**
 * まとめ役が落とした指摘の文と、観点ごとの内訳。
 *
 * @param dropped まとめ役が指摘を確かめ終えた、PR 前のレビューの数と、観点ごとの落とした数。
 * @returns 1行目が合計の文で、続く行が、落とした観点だけの内訳である。どの行も、字下げを足して80桁に収まる。
 */
export function aspectDroppedLines({
  count,
  findings,
}: Metrics["byAspect"]["dropped"]): string[] {
  const total = Object.values(findings).reduce((sum, one) => sum + one, 0);
  const parts = ASPECT_ROWS.flatMap(({ key }) =>
    key === "none" || findings[key] === 0
      ? []
      : [`${key === "unrecorded" ? "記録なし" : key}が${findings[key]}件`],
  );
  return [
    `まとめ役が確かめたレビューは${count}件で、落とした指摘は${total}件です。`,
    ...Array.from(
      { length: Math.ceil(parts.length / DROPPED_PER_LINE) },
      (_, line) =>
        `- ${parts
          .slice(line * DROPPED_PER_LINE, (line + 1) * DROPPED_PER_LINE)
          .join("、")}`,
    ),
  ];
}

/**
 * 観点の表に数えた、監査の数の文。
 *
 * @param count 監査の数。指摘のない監査も含む。
 */
export function aspectAuditCountText(count: number): string {
  return `数えた監査は${count}件です。`;
}
