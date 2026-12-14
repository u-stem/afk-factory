import { changeSizeKeyOf } from "@/server/domain/change-size";
import type { ChangeSummary } from "@/server/domain/change-summary";
import {
  type ReviewFlagKind,
  reviewFlagReason,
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
  return RISK_TIERS.some((tier) => tier === value);
}

// 危険度を `high` にする、人の確認が要る変更の印の種類。並べた順が、理由の並びになる。
// 印は、変わったファイルの形から決めた事実で(`reviewFlags`)、同じ範囲の差分を読み直さずに使う。
// 印の決め方(どのパスが当たるか)は `review-flags.ts` が SSOT で、ここでは複製しない。
// 保護するパス(`protected_paths`)は、リポジトリの `.afk-factory/config.json` の `protectedPaths` に書かれたパスで、危険度でも `high` にする。
// コミットのメッセージの印(`closing_reference`、`unread_commits`)は、ファイルの変更ではないので入れない。
const HIGH_FLAG_KINDS = [
  // DB の migration。戻しにくく、データに触れる。
  "migrations",
  // 依存の宣言とロックファイル。ツールの版の指定(`mise.toml` など)も含む。
  "dependencies",
  // CI のファイル。ファクトリーの外で、権限を持つコードが動く。
  "ci_files",
  // デプロイの設定。
  "deploy_config",
  // エージェントへの指示、Claude Code の設定、MCP の設定、ファクトリーの設定。エージェントの振る舞いを変える。
  "agent_instructions",
  "claude_settings",
  "mcp_config",
  "factory_config",
  // リポジトリの持ち主が、触れる前に人の目を求めたパス。
  "protected_paths",
  // テストのファイルを消した。検証を弱められる。
  "test_deleted",
] as const satisfies readonly ReviewFlagKind[];

// 危険度を `medium` にする印の種類。テスト、lint、カバレッジ、型検査の設定。
const MEDIUM_FLAG_KINDS = [
  "tooling_config",
] as const satisfies readonly ReviewFlagKind[];

/**
 * 変更の大きさによる理由。
 * 区分の境界は、変更の大きさの区分(`changeSizeKeyOf`)をそのまま使い、別の境界を持たない。
 *
 * - `size_500`: 変わった行が 500 以上(`500_or_more`)。`high`
 * - `size_200`: 変わった行が 200 から 499(`200_to_499`)。`medium`
 */
const SIZE_REASON_TEXTS = {
  size_500: "変更が 500 行以上",
  size_200: "変更が 200 行以上",
} as const;

/**
 * 危険度の理由の鍵。保存する値なので、決めた名前を変えない。
 *
 * 印の種類(`ReviewFlagKind`)の名前をそのまま使う。変更の大きさの理由だけ、`size_` で始まる。
 */
export const RISK_REASON_CODES = [
  ...HIGH_FLAG_KINDS,
  "size_500",
  ...MEDIUM_FLAG_KINDS,
  "size_200",
] as const;

/** 危険度の理由の鍵。 */
export type RiskReasonCode = (typeof RISK_REASON_CODES)[number];

/** 変更の危険度の判定。段階と、その段階にした理由。 */
export type RiskAssessment = {
  readonly tier: RiskTier;
  /** その段階にした理由。`low` は空。決めた順に並ぶ(`RISK_REASON_CODES` の並び)。 */
  readonly reasons: readonly RiskReasonCode[];
};

/**
 * 理由の鍵の、人に見せる文を返す。
 *
 * 印の理由は、印の文(`reviewFlagReason`)と同じである。PR の本文に書く文と同じ。
 *
 * @param code 危険度の理由の鍵。
 * @returns 日本語の理由。
 */
export function riskReasonText(code: RiskReasonCode): string {
  return code === "size_500" || code === "size_200"
    ? SIZE_REASON_TEXTS[code]
    : reviewFlagReason(code);
}

/**
 * 変更の要約から、変更の危険度を決める。決まりは固定で、エージェントの判断は入れない。
 *
 * - `high`: 人の確認が要る変更の印のうち `HIGH_FLAG_KINDS` のどれかがあるか、変わった行が 500 以上
 * - `medium`: `high` でなく、`MEDIUM_FLAG_KINDS` の印があるか、変わった行が 200 から 499
 * - `low`: それ以外
 *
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
    ...(size === "500_or_more" ? (["size_500"] as const) : []),
  ];
  if (high.length > 0) return { tier: "high", reasons: high };
  const medium: readonly RiskReasonCode[] = [
    ...MEDIUM_FLAG_KINDS.filter((kind) => kinds.has(kind)),
    ...(size === "200_to_499" ? (["size_200"] as const) : []),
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
