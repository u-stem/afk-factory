import {
  flowOf,
  type WorkItemKind,
  type WorkItemSource,
} from "@/server/domain/work-item";

/**
 * 費用を分ける、作業の種類の鍵。並びは、画面と `afktory metrics` が出す順である。
 *
 * - `implementation`: コードを書く作業。初期設定も入る
 * - `review`: PR のレビュー
 * - `investigation`: 人が頼んだ調査
 * - `audit`: マージした PR の監査。タスクの種別は調査だが、頼む人と量が違うので分ける
 */
export const SPENDING_KEYS = [
  "implementation",
  "review",
  "investigation",
  "audit",
] as const;

type SpendingKey = (typeof SPENDING_KEYS)[number];

/** 期間の中に始めた実行の費用を、タスクの種別と追加元で足したもの。 */
export type SpendingRecord = {
  readonly kind: WorkItemKind;
  readonly source: WorkItemSource;
  /** 米ドル。 */
  readonly costUsd: number;
};

/** 期間の中に始めた実行の費用。 */
export type SpendingMetrics = {
  /** 合計(米ドル)。 */
  readonly totalUsd: number;
  /** 作業の種類ごとの費用(米ドル)。合計は `totalUsd` と一致する。 */
  readonly byWork: Readonly<Record<SpendingKey, number>>;
};

function spendingKeyOf({ kind, source }: SpendingRecord): SpendingKey {
  const flow = flowOf(kind);
  switch (flow) {
    case "implementation":
    case "setup":
      return "implementation";
    case "review":
      return "review";
    case "investigation":
      return source === "audit" ? "audit" : "investigation";
  }
}

/**
 * 実行の費用を、作業の種類ごとに足す。
 *
 * ほかの数字と違い、初期設定も、失敗した実行も、動いている実行も数える。使った額のすべてを見せるため。
 *
 * @param records 期間の中に始めた実行の費用。
 */
export function computeSpending(
  records: readonly SpendingRecord[],
): SpendingMetrics {
  const byWork: Record<SpendingKey, number> = {
    implementation: 0,
    review: 0,
    investigation: 0,
    audit: 0,
  };
  let totalUsd = 0;
  for (const record of records) {
    byWork[spendingKeyOf(record)] += record.costUsd;
    totalUsd += record.costUsd;
  }
  return { totalUsd, byWork };
}
