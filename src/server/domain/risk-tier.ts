import {
  changeSizeKeyOf,
  changeSizeRangeText,
} from "@/server/domain/change-size";
import type { ChangeSummary } from "@/server/domain/change-summary";
import { isOneOf } from "@/server/domain/is-one-of";
import {
  REVIEW_FLAG_KINDS,
  type ReviewFlagKind,
} from "@/server/domain/review-flags";

/**
 * 変更の危険度の段階。低い順。保存する値なので、決めた名前を変えない。
 *
 * 画面と保存のための安定した鍵で、人に見せる語は `src/shared/risk-tier-text.ts` が持つ。
 */
export const RISK_TIERS = ["low", "medium", "high"] as const;

/** 変更の危険度の段階。 */
export type RiskTier = (typeof RISK_TIERS)[number];

/**
 * 段階の、人に見せる語。PR の本文に書く。
 *
 * 画面と `afkctl` の語は、`src/shared/risk-tier-text.ts` の `RISK_TIER_LABELS` で、同じ語を持つ。
 */
export const RISK_TIER_LABELS = {
  low: "低",
  medium: "中",
  high: "高",
} as const satisfies Record<RiskTier, string>;

/**
 * 値が、危険度の段階かを答える。
 *
 * @param value 保存した値など、段階かどうか分からない文字列。
 */
export function isRiskTier(value: string): value is RiskTier {
  return isOneOf(RISK_TIERS, value);
}

// 印の種類ごとの、危険度への効き方。`high` は危険度を高に、`medium` は中にする。`none` は、危険度に使わない。
// 表は、印の種類のすべてを持つ。印の種類(`REVIEW_FLAG_KINDS`)を足すと、ここに足すまで型検査が通らない。
// 印は、変わったファイルの形から決めた事実で(`reviewFlags`)、同じ範囲の差分を読み直さずに使う。
// 印の決め方(どのパスが当たるか)は `review-flags.ts` が SSOT で、ここでは複製しない。
const FLAG_RISKS = {
  // エージェントへの指示、Claude Code の設定、MCP の設定、ファクトリーの設定。エージェントの振る舞いを変える。
  agent_instructions: "high",
  claude_settings: "high",
  mcp_config: "high",
  factory_config: "high",
  // テストのファイルを消した。検証を弱められる。
  test_deleted: "high",
  // 既存のテストのファイルを変えた。期待を書き換えたかもしれないが、正当な変更も多いので、高にはしない。
  // 中は、記録と集計の区分に使うだけで、PR 前のレビューの判断(高だけ)は変えない。
  test_changed: "medium",
  // テストを飛ばす書き方を足した。検証が通らなくなる代わりに、検証そのものを外せる。テストの削除と同じ扱い。
  test_skipped: "high",
  // テストのファイルを読めず、飛ばす書き方を足したかを確かめていない。足したとは言えないが、足していないとも言えないので、足したときと同じ扱い。
  test_unread: "high",
  // テスト、lint、カバレッジ、型検査の設定。検証を弱められるが、テストの削除ほどではない。
  tooling_config: "medium",
  // 依存の宣言とロックファイル。ツールの版の指定(`mise.toml` など)も含む。
  dependencies: "high",
  // デプロイの設定。
  deploy_config: "high",
  // インフラの定義(Terraform、Helm、Kubernetes など)。実行環境と権限を変える。
  infra_config: "high",
  // DB の migration とスキーマの定義。戻しにくく、データに触れる。
  migrations: "high",
  // リポジトリの持ち主が、触れる前に人の目を求めたパス(`.afk-factory/config.json` の `protectedPaths`)。
  protected_paths: "high",
  // CI のファイル。ファクトリーの外で、権限を持つコードが動く。
  ci_files: "high",
  // コミットのメッセージの印は、ファイルの変更ではないので、危険度に使わない。
  closing_reference: "none",
  unread_commits: "none",
} as const satisfies Record<ReviewFlagKind, "high" | "medium" | "none">;

/** 危険度の理由になる印の種類。 */
type RiskFlagKind = {
  [Kind in ReviewFlagKind]: (typeof FLAG_RISKS)[Kind] extends "none"
    ? never
    : Kind;
}[ReviewFlagKind];

// 表で、段階に効く印の種類を、`REVIEW_FLAG_KINDS` の順に返す。
function kindsAt(level: "high" | "medium"): readonly RiskFlagKind[] {
  return REVIEW_FLAG_KINDS.filter(
    (kind): kind is RiskFlagKind => FLAG_RISKS[kind] === level,
  );
}

const HIGH_FLAG_KINDS = kindsAt("high");
const MEDIUM_FLAG_KINDS = kindsAt("medium");

/**
 * 変更の大きさによる理由の鍵。区分の境界は、変更の大きさの区分(`changeSizeKeyOf`)をそのまま使い、別の境界を持たない。
 * 鍵に数字を入れない。境界を変えても、保存した鍵が嘘にならないため。
 *
 * - `large_change`: 変更の大きさの区分が `500_or_more`。`high`
 * - `medium_change`: 変更の大きさの区分が `200_to_499`。`medium`
 */
const SIZE_REASON_CODES = ["large_change", "medium_change"] as const;

/**
 * 危険度の理由の鍵。保存する値なので、決めた名前を変えない。
 *
 * 印の種類(`ReviewFlagKind`)の名前をそのまま使う。変更の大きさの理由だけ、`large_change` と `medium_change` である。
 * 並びは、高の印、`large_change`、中の印、`medium_change` の順で、理由の並びになる。
 */
export const RISK_REASON_CODES: readonly RiskReasonCode[] = [
  ...HIGH_FLAG_KINDS,
  "large_change",
  ...MEDIUM_FLAG_KINDS,
  "medium_change",
];

/** 危険度の理由の鍵。 */
export type RiskReasonCode = RiskFlagKind | (typeof SIZE_REASON_CODES)[number];

/**
 * 値が、危険度の理由の鍵かを答える。
 *
 * @param value 保存した値など、鍵かどうか分からない文字列。
 */
export function isRiskReasonCode(value: string): value is RiskReasonCode {
  return isOneOf(RISK_REASON_CODES, value);
}

/** 変更の危険度の判定。段階と、その段階にした理由。 */
export type RiskAssessment = {
  readonly tier: RiskTier;
  /** その段階にした理由。`low` は空。決めた順に並ぶ(`RISK_REASON_CODES` の並び)。 */
  readonly reasons: readonly RiskReasonCode[];
};

// 印の種類の短い名前。画面の表の行の名前(`src/shared/metrics-text.ts` の `CHANGE_FLAG_KIND_LABELS`)と同じ。
// サーバーは shared を import しないので写してある。テストが突き合わせる。
const FLAG_LABELS = {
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
} as const satisfies Record<RiskFlagKind, string>;

/**
 * 理由の鍵の、人に見せる短い名前を返す。PR の本文と、API の `reason` と、画面と `afkctl` が、同じ名前を使う。
 *
 * 印の種類は、表の行の名前と同じである。大きさの理由は、区分の名前(`changeSizeRangeText`)で、境界の数字を区分の定義から作る。
 *
 * @param code 危険度の理由の鍵。
 * @returns 名詞の短い名前。
 */
export function riskReasonLabel(code: RiskReasonCode): string {
  switch (code) {
    case "large_change":
      return changeSizeRangeText("500_or_more");
    case "medium_change":
      return changeSizeRangeText("200_to_499");
    default:
      return FLAG_LABELS[code];
  }
}

/**
 * 変更の要約から、変更の危険度を決める。決まりは固定で、エージェントの判断は入れない。
 *
 * - `high`: 人の確認が要る変更の印のうち、表(`FLAG_RISKS`)で高になる種類があるか、変更の大きさの区分が `500_or_more`
 * - `medium`: `high` でなく、表で中になる種類の印があるか、変更の大きさの区分が `200_to_499`
 * - `low`: それ以外
 *
 * 行を数えなかったファイル(バイナリなど)は、変わった行に入らない。バイナリだけの変更は、行が 0 で、低になりうる。
 * 理由は、決めた段階にした理由だけを返す。`high` のときは、`medium` の理由は並べない。
 * 今は記録するだけで、ファクトリーの動きは、危険度で変えない。
 *
 * @param summary PR ぜんたいの差分の要約。
 */
export function assessRisk(summary: ChangeSummary): RiskAssessment {
  const kinds = new Set(summary.flags.map((flag) => flag.kind));
  const size = changeSizeKeyOf(summary);
  const high: readonly RiskReasonCode[] = [
    ...HIGH_FLAG_KINDS.filter((kind) => kinds.has(kind)),
    ...(size === "500_or_more" ? (["large_change"] as const) : []),
  ];
  if (high.length > 0) return { tier: "high", reasons: high };
  const medium: readonly RiskReasonCode[] = [
    ...MEDIUM_FLAG_KINDS.filter((kind) => kinds.has(kind)),
    ...(size === "200_to_499" ? (["medium_change"] as const) : []),
  ];
  return medium.length > 0
    ? { tier: "medium", reasons: medium }
    : { tier: "low", reasons: [] };
}

/**
 * 危険度の区分の鍵。低い順で、最後が、危険度を持たないもの。
 *
 * 保存はしない。数字の集計(`computeMetrics`)の鍵として、API と `afkctl metrics` が使う。
 */
export const RISK_GROUP_KEYS = [...RISK_TIERS, "unrecorded"] as const;

/** 危険度の区分の鍵。 */
export type RiskGroupKey = (typeof RISK_GROUP_KEYS)[number];

/**
 * 危険度の区分を決める。
 *
 * @param tier 実行が記録した危険度の段階。記録がなければ null。
 * @returns 区分の鍵。記録がなければ `unrecorded`。
 */
export function riskGroupOf(tier: RiskTier | null): RiskGroupKey {
  return tier ?? "unrecorded";
}

/**
 * 危険度の区分のすべてに、値を作って並べる。
 *
 * 区分を足したときに、ここを直し忘れると、型が通らない。
 *
 * @param make 区分から値を作る関数。
 */
export function mapRiskGroups<Value>(
  make: (key: RiskGroupKey) => Value,
): Record<RiskGroupKey, Value> {
  return {
    low: make("low"),
    medium: make("medium"),
    high: make("high"),
    unrecorded: make("unrecorded"),
  };
}
