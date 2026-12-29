import type { ChangeSummary } from "@/server/domain/change-summary";
import type { ReviewFlagKind } from "@/server/domain/review-flags";

/**
 * 変更の大きさの区分の鍵。小さい順で、最後が、要約を持たないもの。
 *
 * 保存はしない。数字の集計(`computeMetrics`)の鍵として、API と `afkctl metrics` が使う。
 * 鍵に境界の数字を含めるので、境界を変えるときは、鍵も変える。
 */
export const CHANGE_SIZE_KEYS = [
  "under_50",
  "50_to_199",
  "200_to_499",
  "500_or_more",
  "unrecorded",
] as const;

/** 変更の大きさの区分。 */
export type ChangeSizeKey = (typeof CHANGE_SIZE_KEYS)[number];

/**
 * 区分ごとの、変わった行の数の上限(含まない)。最後の区分(`500_or_more`)に上限はない。
 *
 * 境界は暫定である。数字を見て、決め直すことがある。
 * 変更の危険度(`assessRisk`)は、大きさを見ない。大きい変更かは、本体のコードの行だけで決める(`isLargeChange`)。
 * 境界の SSOT はここだけで、鍵(`CHANGE_SIZE_KEYS`)と文書(`docs/reference/metrics.md`)が、同じ値を持つ。
 */
const UPPER_LIMITS = {
  under_50: 50,
  "50_to_199": 200,
  "200_to_499": 500,
} as const;

/**
 * 大きい変更とする、本体のコードで変わった行の数。
 *
 * 大きい変更は、不具合を見落としやすいので、PR 前のレビューを必ず行い、マージの後に必ず監査する。
 * 監査した123件の PR で、中以上の不具合が見つかった割合は、300行以上で78件のうち19件、300行未満で45件のうち1件だった(2026年12月に数えた)。
 * 見直す時期: 監査した PR が、数え直せるだけ増えたとき。
 */
export const LARGE_CHANGE_LINES = 300;

/**
 * 不具合を見落としやすい、大きい変更かを答える。
 *
 * 数えるのは、本体のコードの行だけである(`ChangeSummary.productionLines`)。テスト、文書、道具が書くファイルは、数えない。
 *
 * @param productionLines 本体のコードの、足した行と消した行の合計。記録がなければ null で、大きいとはみなさない。
 */
export function isLargeChange(productionLines: number | null): boolean {
  return productionLines !== null && productionLines >= LARGE_CHANGE_LINES;
}

/**
 * `200_to_499` の区分の下限から上を、短い名前にする。境界は `UPPER_LIMITS` から作り、別に持たない。
 *
 * PR 後のレビューを自動で頼む理由(`autoReviewReasonLabel`)が使う。
 *
 * @returns `200行以上` の形の名前。
 */
export function changeSizeFloorText(): string {
  return `${UPPER_LIMITS["50_to_199"]}行以上`;
}

/**
 * 変更の大きさの区分を決める。
 *
 * 大きさは、足した行と消した行の合計である。行を数えなかったファイル(バイナリなど)は入らない。
 *
 * @param summary 変更の要約。記録がなければ null。
 * @returns 区分の鍵。要約がなければ `unrecorded`。
 */
export function changeSizeKeyOf(summary: ChangeSummary | null): ChangeSizeKey {
  if (summary === null) return "unrecorded";
  const lines = summary.addedLines + summary.deletedLines;
  if (lines < UPPER_LIMITS.under_50) return "under_50";
  if (lines < UPPER_LIMITS["50_to_199"]) return "50_to_199";
  if (lines < UPPER_LIMITS["200_to_499"]) return "200_to_499";
  return "500_or_more";
}

/** 人の確認が要る変更の印の有無で分けた区分の鍵。`unrecorded` は、要約がないもの。 */
export const CHANGE_FLAG_GROUP_KEYS = [
  "flagged",
  "unflagged",
  "unrecorded",
] as const;

/** 人の確認が要る変更の印の有無で分けた区分。 */
export type ChangeFlagGroupKey = (typeof CHANGE_FLAG_GROUP_KEYS)[number];

/**
 * 印の有無の区分を決める。
 *
 * @param summary 変更の要約。記録がなければ null。
 * @returns 印が1種類でもあれば `flagged`、なければ `unflagged`、要約がなければ `unrecorded`。
 */
export function changeFlagGroupOf(
  summary: ChangeSummary | null,
): ChangeFlagGroupKey {
  if (summary === null) return "unrecorded";
  return summary.flags.length === 0 ? "unflagged" : "flagged";
}

/**
 * 大きさの区分のすべてに、値を作って並べる。
 *
 * 区分を足したときに、ここを直し忘れると、型が通らない。
 *
 * @param make 区分から値を作る関数。
 */
export function mapChangeSizes<Value>(
  make: (key: ChangeSizeKey) => Value,
): Record<ChangeSizeKey, Value> {
  return {
    under_50: make("under_50"),
    "50_to_199": make("50_to_199"),
    "200_to_499": make("200_to_499"),
    "500_or_more": make("500_or_more"),
    unrecorded: make("unrecorded"),
  };
}

/**
 * 印の有無の区分のすべてに、値を作って並べる。
 *
 * @param make 区分から値を作る関数。
 */
export function mapChangeFlagGroups<Value>(
  make: (key: ChangeFlagGroupKey) => Value,
): Record<ChangeFlagGroupKey, Value> {
  return {
    flagged: make("flagged"),
    unflagged: make("unflagged"),
    unrecorded: make("unrecorded"),
  };
}

/**
 * 人の確認が要る変更の印の種類のすべてに、値を作って並べる。
 * 種類を足したときに、ここを直し忘れると、型が通らない。
 *
 * @param make 種類から値を作る関数。
 */
export function mapReviewFlagKinds<Value>(
  make: (kind: ReviewFlagKind) => Value,
): Record<ReviewFlagKind, Value> {
  return {
    agent_instructions: make("agent_instructions"),
    claude_settings: make("claude_settings"),
    mcp_config: make("mcp_config"),
    factory_config: make("factory_config"),
    test_deleted: make("test_deleted"),
    test_changed: make("test_changed"),
    test_skipped: make("test_skipped"),
    test_unread: make("test_unread"),
    tooling_config: make("tooling_config"),
    dependencies: make("dependencies"),
    deploy_config: make("deploy_config"),
    infra_config: make("infra_config"),
    migrations: make("migrations"),
    protected_paths: make("protected_paths"),
    ci_files: make("ci_files"),
    closing_reference: make("closing_reference"),
    unread_commits: make("unread_commits"),
  };
}
