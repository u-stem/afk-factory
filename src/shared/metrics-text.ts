import type { Metrics, MetricsSeries } from "@/shared/api-types";
import { JST_TIME_ZONE } from "@/shared/calendar-day";
import { CAUTION_LABEL } from "@/shared/caution-text";
import { formatDate } from "@/shared/date-format";
import { REVIEW_FINDING_LABEL_TEXT } from "@/shared/review-report-text";
import { FAILURE_LABELS } from "@/shared/run-labels";

/**
 * 期間の数字の名前。`afktory metrics` と、画面の「統計」が、同じ数字を同じ名前で呼ぶために、ここに1つだけ持つ。
 *
 * どの数字を、どの期間に、どう数えるかの SSOT は `docs/reference/metrics.md` にある。ここは名前だけを持つ。
 * 画面だけが使う言葉(節の見出し、凡例など)は、ここに置かない。
 */
export const METRIC_LABELS = {
  pullRequestCount: "PR の件数",
  mergedCount: "マージした",
  closedCount: "閉じた",
  mergedUntouched: "人の手を入れずにマージ",
  mergedWithoutHumanCommits: "人がコミットを追加せずにマージ",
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

/** 期間の中に始めた実行の費用。 */
type Spending = Metrics["spending"];

/**
 * 費用を分ける、作業の種類の並び。
 *
 * サーバーの `SPENDING_KEYS`(`src/server/domain/metrics-spending.ts`)を写したものである。テストが、サーバーの並びと突き合わせる。
 */
export const SPENDING_KEYS: readonly (keyof Spending["byWork"])[] = [
  "implementation",
  "review",
  "investigation",
  "audit",
];

/** 費用の数字の名前。`title` は、節の見出しである。 */
export const SPENDING_TEXT = {
  title: "費用",
  total: "費用の合計",
  byWork: {
    implementation: "実装",
    review: "レビュー",
    investigation: "調査",
    audit: "監査",
  },
} as const satisfies {
  readonly title: string;
  readonly total: string;
  readonly byWork: Record<keyof Spending["byWork"], string>;
};

/**
 * レビューの数字のうち、`afktory metrics` と画面の「統計」が、同じ名前で呼ぶものの名前。
 *
 * 画面だけが使う名前(内訳の行など)は、画面の側(`src/client/features/stats/lib/review-labels.ts`)が持つ。
 * `afktory metrics` だけが使う、字下げした内訳の短い名前は、`src/cli/render/metrics.ts` が持つ。
 */
export const REVIEW_METRIC_LABELS = {
  count: "レビューの回数",
  costUsdPerReview: "レビュー1回あたりの費用",
  activeMsPerReview: "レビュー1回あたりの動いていた時間",
  findingTotal: "指摘の件数",
  withoutFindings: "指摘のないレビューの割合",
  findingHandedOffCount: "元のタスクに渡した指摘",
} as const;

/**
 * `must` の指摘が1件以上あったレビューの割合の名前を作る。
 * `afktory metrics` と画面の「統計」が、同じ名前で呼ぶ。
 *
 * @returns 行の名前。
 */
export function reviewWithMustLabel(): string {
  return `${REVIEW_FINDING_LABEL_TEXT.must} のあるレビューの割合`;
}

/** 閉じた PR のうち、閉じた理由をまだ選んでいないものの名前。選んだ理由の名前は `CLOSE_REASON_LABELS` にある。 */
export const CLOSE_REASON_UNSET_LABEL = "まだ選んでいない";

/**
 * 閉じた PR の、理由ごとの数の行の名前を作る。`afktory metrics` が使う。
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

/** 注意が必要な変更の印の有無の区分の鍵。 */
export type ChangeFlagGroupKey =
  keyof ChangeBreakdown["pullRequests"]["byFlag"];

/** 注意が必要な変更の印の種類。 */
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

/** 印の有無の区分の表示名。「注意が必要な変更」の見出しの下の行の名前になる。 */
export const CHANGE_FLAG_GROUP_LABELS = {
  flagged: "あり",
  unflagged: "なし",
  unrecorded: "記録なし",
} as const satisfies Record<ChangeFlagGroupKey, string>;

/**
 * 区分の表の見出し。`afktory metrics` が使う。画面は、分け方を選ぶ1つの表にするので、別の名前で呼ぶ。
 *
 * 括弧の中は、何を数えた表かを言う。PR の表とレビューの表は、数える対象も列も違う。
 */
export const CHANGE_TABLE_TITLES = {
  pullRequestSize: "変更の大きさ（PR）",
  pullRequestFlag: `${CAUTION_LABEL}（PR）`,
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
  "implicit_commands",
  "factory_config",
  "test_deleted",
  "test_skipped",
  "test_unread",
  "hidden_characters",
  "contents_unread",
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
  implicit_commands: "自動で動く設定",
  factory_config: "ファクトリー設定",
  test_deleted: "テスト削除",
  test_skipped: "テスト飛ばし",
  test_unread: "テスト未確認",
  hidden_characters: "見えない文字",
  contents_unread: "中身未確認",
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
 * PR 前のレビューの結果の区分の表示名。`afktory metrics` と画面の「品質」のタブが、同じ名前で呼ぶ。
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
  "run_budget",
  "run_time",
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
  budget_short: "1回の実行の残りの金額が足りない",
  time_short: "1回の実行の残りの時間が足りない",
  diff_unreadable: "差分を読めない",
  budget_cap: "レビューの金額の上限",
  time_cap: "レビューの時間の上限",
  run_budget: "1回の実行の金額の上限",
  run_time: "1回の実行の時間の上限",
  run_limit: "実行の上限",
  extension_mismatch: "拡張の変更",
  agent_error: "エージェントの失敗",
  no_report: "報告が得られない",
  unreadable_record: "記録を読み込めない",
} as const satisfies Record<PrePrFailureReason | PrePrSkipReason, string>;

/**
 * PR 前のレビューの、理由ごとの件数の行の名前を作る。`afktory metrics` が使う。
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
 * PR 前のレビューの数字の名前。`afktory metrics` と画面の「統計」が、同じ名前で呼ぶ。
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

/**
 * モデルごとの呼び出しの言葉。`afktory metrics` の表が使う。画面の「費用」のタブは、名前のない行だけを、同じ名前で呼ぶ。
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
 * 記録が届いた起動の数の文を作る。`afktory metrics` は表の下にいつも出し、画面は届いた数が少ないときだけ出す。
 * 記録は欠けることがあるので、数字が、期間のすべての起動のものではないと言う。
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
 * 行の上限を超えて、1つにまとめた行の名前を作る。
 * `afktory metrics` はモデルと effort の組を、画面の「費用」のタブはモデルを、同じ書き方で呼ぶ。
 *
 * @param groups まとめた数。
 * @returns 行の名前。
 */
export function modelCallOthersLabel(groups: number): string {
  return `その他${groups}件`;
}

/** 観点ごとの数字の、行の鍵。監査だけが使う `none`(どの観点にも当たらない)も含む。 */
type AspectRowKey = keyof Metrics["byAspect"]["audits"]["findings"];

/**
 * 観点ごとの数字の行。`afktory metrics` が、この順に並べる。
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

/** 観点ごとの数字の節の、見出しと説明。`afktory metrics` だけが出す。 */
export const ASPECT_TEXT = {
  title: "観点",
  /** 表の列の読み方。「PR 前」と「PR 後」は、指摘の数ではない。 */
  note: "「PR 前」と「PR 後」は、その観点を見させたレビューの数です。",
} as const;

/**
 * 監査の指摘を、レビューにその観点を見させたかで分けた表の、見出しと説明。`afktory metrics` だけが出す。
 *
 * 列の名前は、3桁の数でも80桁に収まるように縮めてある。意味は、docs/reference/metrics.md の「観点ごとの数字」にある。
 */
export const AUDIT_COVERAGE_TEXT = {
  title: "監査の指摘",
  asked: "対象 PR",
  notAsked: "対象外 PR",
  findings: "指摘",
  missed: "見落とし",
  unknown: "不明",
  /** 表の列の読み方。何の「対象」かと、数えているものが違う列を言う。 */
  notes: [
    "「対象 PR」は監査した PR のうち、その観点をレビューで見た PR の数です。",
    "「対象 PR」と「対象外 PR」に入らない PR は、見たか分からない PR です。",
    "「指摘」「見落とし」「不明」は監査の指摘の数です。",
  ],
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
    `まとめ役が確認したレビューは${count}件で、落とした指摘は${total}件です。`,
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

type SeriesMetrics = MetricsSeries["buckets"][number]["metrics"];

/** 記録の揃い方を添えた件数。 */
export type RecordedCount = Metrics["internalErrors"];

/** 失敗の3つの件数の鍵。 */
export type FailureCountId =
  "stoppedRunCount" | "internalErrors" | "unexpectedStops";

/** 失敗の件数1つの、名前と、数字からの取り出し方。 */
export type FailureCountDef = {
  readonly id: FailureCountId;
  readonly label: string;
  /** 期間の数字か、区切りの数字から、件数を取り出す。 */
  readonly of: (metrics: SeriesMetrics) => RecordedCount;
};

/**
 * 失敗の3つの件数。`afktory metrics` と画面の「失敗」のタブが、同じ名前で、同じ数字を、この順に並べる。
 *
 * 作業の失敗か停止は、止まった割合の分子である。実行の記録から数えるので、いつの期間でも揃っている。
 */
export const FAILURE_COUNTS = {
  stoppedRunCount: {
    id: "stoppedRunCount",
    label: "作業の失敗か停止",
    of: ({ stoppedRuns }) => ({
      count: stoppedRuns.numerator,
      recording: "full",
      since: null,
    }),
  },
  internalErrors: {
    id: "internalErrors",
    label: "内部エラー",
    of: ({ internalErrors }) => internalErrors,
  },
  unexpectedStops: {
    id: "unexpectedStops",
    label: "予期しない停止",
    of: ({ unexpectedStops }) => unexpectedStops,
  },
} as const satisfies { readonly [Id in FailureCountId]: FailureCountDef };

/** 失敗の節の言葉。`afktory metrics` と画面の「失敗」のタブが、同じ言葉を使う。 */
export const FAILURE_TEXT = {
  /** 節とタブの名前。 */
  title: "失敗",
  stopReasons: "作業の失敗か停止の理由",
  /** 理由の終わりに添える行の名前。理由の件数とは別の数え方である。 */
  awaitedInput: "このうち入力待ちになった実行",
  internalErrorGroups: "内部エラーの場所と種類",
} as const;

/** 期間に記録がないことの印。0件と見分けるため、数を書かない。 */
export const NO_RECORDING_TEXT = "記録なし";

/** 期間に記録がないときに、内訳や推移の代わりに出す文。 */
const RECORDING_ABSENT_TEXT =
  "この期間は、記録を始める前か、保存の期限を過ぎています。";

/**
 * 件数を、数と単位に分けて書く。
 *
 * 記録が期間の一部だけなら、単位を「件以上」にする。記録がなければ、数の代わりに「記録なし」と書く。
 *
 * @param recorded 記録の揃い方を添えた件数。
 * @returns 数と単位。記録がなければ、単位は空。
 */
export function recordedCountParts({ count, recording }: RecordedCount): {
  readonly amount: string;
  readonly unit: string;
} {
  return count === null
    ? { amount: NO_RECORDING_TEXT, unit: "" }
    : {
        amount: String(count),
        unit: recording === "partial" ? "件以上" : "件",
      };
}

/**
 * 件数を、1つの文字列で書く(`12件`、`12件以上`、`記録なし`)。
 *
 * @param recorded 記録の揃い方を添えた件数。
 * @returns 書いた文字列。
 */
export function recordedCountText(recorded: RecordedCount): string {
  const { amount, unit } = recordedCountParts(recorded);
  return `${amount}${unit}`;
}

/**
 * いつからの記録かの文を作る(`12月25日からの記録`)。日付は日本時間で書く。
 *
 * `afktory metrics` が、件数に添える。画面の大きな数字には、添えない(`docs/ui/stats.md` の「失敗のタブ」)。
 *
 * @param recorded 記録の揃い方を添えた件数。
 * @param now 今の時刻。日付に年を書くかを決める。
 * @returns 文。記録が期間の一部だけのときのほかは undefined。
 */
export function recordingNote(
  { recording, since }: RecordedCount,
  now: Date,
): string | undefined {
  return recording !== "partial" || since === null
    ? undefined
    : `${formatDate(new Date(since), now, JST_TIME_ZONE)}からの記録`;
}

/**
 * 件数が0か、記録がないときに、内訳や推移の代わりに出す文を作る。
 *
 * 記録が期間の一部だけでも、断りを付けない。画面の件数の箱が「0件」とだけ書くのと、そろえるため。
 * `afktory metrics` も同じ文を使う。記録の始まりの日は、件数の横に出す(`recordingNote`)。
 *
 * @param label 数えたものの名前(`FAILURE_COUNTS` の `label`)。
 * @param recording 期間の記録の揃い方。
 * @returns 文。
 */
export function failureEmptyText(
  label: string,
  recording: RecordedCount["recording"],
): string {
  return recording === "none"
    ? RECORDING_ABSENT_TEXT
    : `この期間に${label}はありません。`;
}

/** 失敗の内訳の1行。 */
export type FailureRow = {
  readonly id: string;
  readonly label: string;
  readonly count: number;
};

/** 作業の失敗か停止の理由の表示名。失敗の理由は、一覧や詳細と同じ文を使う。並びは、同じ件数の理由を並べる順である。 */
const STOP_REASON_LABELS = {
  ...FAILURE_LABELS,
  change_unneeded: "変更は不要でした",
  paused_without_failure: "失敗せずに一時停止",
  unrecorded: "理由の記録なし",
} as const satisfies Record<keyof Metrics["stopReasons"]["counts"], string>;

/**
 * 作業の失敗か停止の、理由ごとの行を作る。
 *
 * @param counts 理由ごとの件数。
 * @returns 1件以上の理由だけを、多い順に並べた行。
 */
export function stopReasonRows(
  counts: Metrics["stopReasons"]["counts"],
): FailureRow[] {
  const countOf = new Map(Object.entries(counts));
  return Object.entries(STOP_REASON_LABELS)
    .flatMap(([id, label]) => {
      const count = countOf.get(id);
      return count ? [{ id, label, count }] : [];
    })
    .toSorted((a, b) => b.count - a.count);
}

type InternalErrorGroups = Metrics["internalErrorGroups"];

/** 内部エラーが起きた場所の表示名。場所が増えたら、型検査が名前を足すまで通らない。 */
export const INTERNAL_ERROR_SOURCE_LABELS = {
  api: "API",
  mcp: "MCP",
  agent_mcp: "エージェント向けの MCP",
  assistant_mcp: "アシスタント向けの MCP",
  agent_telemetry: "エージェントの記録の受け取り",
  phone: "デバイスの入口",
  diagram: "図の表示",
  route: "その他の入口",
  uncaught: "受け止めていない例外",
  github: "GitHub",
  git_remote: "git のリモート",
  npm: "npm",
  release_check: "新しいバージョンの確認",
  work_start: "着手",
  run: "実行",
  pattern_routing: "パターンの選択",
  readiness_check: "追加前の確認",
  input_brief: "入力待ちの要点",
  item_overview: "説明の要点",
  design_overview: "設計の要点",
  conflict_resolution: "衝突の解消",
  clean_up: "片付け",
  purge: "古い記録の削除",
  pull_request_sync: "PR の監視",
  github_comments: "GitHub のコメントの読み取り",
  github_replies: "GitHub への返信",
  issue_intake: "Issue の取り込み",
  pull_request_review: "PR のレビュー",
  review_fix: "指摘の修正",
  ci_repair: "CI の修正",
  post_merge: "マージの後の監視",
  scheduled_check: "点検",
  improvement_proposal: "再発防止",
  merged_audit: "マージした PR の監査",
  model_review: "モデルの見直し",
  update: "更新",
  repositories: "リポジトリの読み取り",
  agent_github: "エージェント向けの GitHub の読み取り",
  assistant: "アシスタント",
  factory_status: "ファクトリーの状態",
  internal_error_surge: "内部エラーの急増の監視",
  work_log: "作業ログ",
  away: "離席",
  other: "その他の場所",
} as const satisfies Record<
  InternalErrorGroups["rows"][number]["source"],
  string
>;

// 別々に数えなかった種類の名前(サーバーの `OTHER_INTERNAL_ERROR`)と、その表示名。
const OTHER_KIND = "other";
const OTHER_KIND_LABEL = "その他の種類";

// 例外でなく値で返る失敗の種類と、名前を読めなかったエラーの、画面に出す名前。一覧は、サーバーの `RETURNED_FAILURES` と `UNKNOWN_ERROR_KIND` である。
// 場所の名前(「GitHub」など)の後に続けるので、相手の名前は書かない。
const INTERNAL_ERROR_KIND_TEXTS: ReadonlyMap<string, string> = new Map([
  ["gh_missing", "gh が見つかりません"],
  ["gh_timeout", "時間内に応答がありませんでした"],
  ["gh_network", "接続できませんでした"],
  ["gh_rate_limited", "問い合わせの回数が上限に達しました"],
  ["gh_unexpected", "応答を読み取れませんでした"],
  ["gh_unauthenticated", "ログインしていませんでした"],
  ["gh_token_rejected", "トークンが受け付けられませんでした"],
  ["git_network", "接続できませんでした"],
  ["git_failed", "git のコマンドが失敗しました"],
  ["npm_network", "接続できませんでした"],
  ["npm_timeout", "時間内に応答がありませんでした"],
  ["npm_status", "エラーが返りました"],
  ["npm_too_large", "応答が大きすぎて読めませんでした"],
  ["npm_unreadable", "応答を読み取れませんでした"],
  ["release_not_finished", "確認が終わりませんでした"],
  ["release_exit", "確認のコマンドが失敗しました"],
  ["release_unreadable", "結果を読み取れませんでした"],
  ["unknown", "名前のないエラー"],
]);

/**
 * 内部エラーの種類を、画面に出す名前にする。
 *
 * 例外の種類(`SQLiteError SQLITE_BUSY` など)は、ほかに呼び名がないので、記録の名前のまま返す。
 * `afktory metrics` は、どの種類も記録の名前のまま出す。`--json` と MCP が返す名前と、照らせるようにするため。
 *
 * @param kind 記録の種類の名前。
 * @returns 画面に出す名前。
 */
export function internalErrorKindText(kind: string): string {
  return INTERNAL_ERROR_KIND_TEXTS.get(kind) ?? kind;
}

/** 上位の組に入らなかった内部エラーを、まとめた行の `id`。画面が、控えめに出す行を見分けるのに使う。 */
export const INTERNAL_ERROR_OTHERS_ID = "others";

/**
 * 内部エラーの、場所と種類ごとの行を作る。名前は「場所: 種類」にする。
 *
 * @param groups 上位の組と、まとめた残り。
 * @param kindText 種類の名前を、出す文字にする関数。省くと、記録の名前のまま出す。
 * @returns サーバーが返した順(多い順)の行。まとめた残りがあれば、最後に1行で足す。
 */
export function internalErrorRows(
  { rows, others }: InternalErrorGroups,
  kindText: (kind: string) => string = String,
): FailureRow[] {
  return [
    ...rows.map(({ source, kind, count }) => ({
      id: `${source}.${kind}`,
      label: `${INTERNAL_ERROR_SOURCE_LABELS[source]}: ${kind === OTHER_KIND ? OTHER_KIND_LABEL : kindText(kind)}`,
      count,
    })),
    ...(others === null
      ? []
      : [
          {
            id: INTERNAL_ERROR_OTHERS_ID,
            label: `その他（${others.kinds}種類）`,
            count: others.count,
          },
        ]),
  ];
}
