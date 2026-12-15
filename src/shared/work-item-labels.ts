import type { WorkItemKind, WorkItemStatus } from "@/shared/api-types";
import type { FlowPattern } from "@/shared/flow-pattern";

/** 種別の表示名。サーバーの種別が増えたら、型の検査がここの漏れを知らせる。 */
export const KIND_LABELS = {
  feature: "機能",
  bug: "不具合",
  chore: "改善",
  setup: "初期設定",
  investigation: "調査",
  review: "レビュー",
} as const satisfies Record<WorkItemKind, string>;

/**
 * パターンの表示名。実装の流れの項目が選べる3つは、選ぶ欄の語である。
 * ほかのパターンは、流れの種別と同じ名前で、選べないので、欄には出ない。
 */
export const PATTERN_LABELS = {
  implementation: "通常",
  requirements_first: "要件から始める",
  design_first: "設計から始める",
  requirements_design_first: "要件と設計から始める",
  setup: KIND_LABELS.setup,
  investigation: KIND_LABELS.investigation,
  review: KIND_LABELS.review,
} as const satisfies Record<FlowPattern, string>;

/**
 * 状態の表示名。詳細の属性と、一覧の区切りの見出しに使う。
 * 画面の区切りの見出し(`SECTION_LABELS`)は、この表から引く。`afkctl list` は、この表を直に使う。
 */
export const STATUS_LABELS = {
  todo: "待機中",
  on_hold: "保留",
  running: "進行中",
  paused: "一時停止",
  awaiting_input: "入力待ち",
  in_review: "確認待ち",
  reported: "確認待ち",
  done: "完了",
  canceled: "中止",
  failed: "失敗",
} as const satisfies Record<WorkItemStatus, string>;

/**
 * 種別の値かを判定する。
 *
 * @param value 調べる文字列。保存した下書きなど、外から来た値。
 */
export function isWorkItemKind(value: string): value is WorkItemKind {
  return Object.hasOwn(KIND_LABELS, value);
}

/** 種別を、選ぶ欄に並べる順に並べたもの。 */
export const WORK_ITEM_KINDS: readonly WorkItemKind[] =
  Object.keys(KIND_LABELS).filter(isWorkItemKind);

/**
 * 画面、`afkctl`、MCP から足せる種別。`WORK_ITEM_KINDS` から、レビューを除いたもの。
 * レビューの項目は、ラベルを付けた PR から、ファクトリーだけが足す。
 * サーバーの `ADDABLE_KINDS`(src/server/domain/work-item.ts)と同じ並びである。層の向きで import できないので、同じ並びかを、テストで確かめる。
 */
export const ADDABLE_KINDS: readonly WorkItemKind[] = WORK_ITEM_KINDS.filter(
  (kind) => kind !== "review",
);

/**
 * 入力の欄の見出し。画面の追加と編集の欄、`afkctl` の入力の誤りの文が、同じ言葉を使う。
 * 鍵は、API が誤りで返す欄の名前である。
 */
export const FIELD_LABELS = {
  title: "タイトル",
  kind: "種別",
  pattern: "パターン",
  productId: "プロダクト",
  repository: "リポジトリ",
  causedBy: "原因の項目",
  description: "説明",
  content: "修正依頼の内容",
  note: "補足",
} as const;

/** 詳細の属性の見出し。画面の右の欄と、`afkctl show` が、同じ言葉を使う。 */
export const ATTRIBUTE_LABELS = {
  kind: FIELD_LABELS.kind,
  pattern: FIELD_LABELS.pattern,
  status: "状態",
  pullRequest: "PR",
  postMerge: "マージ後",
  review: "レビュー",
  originItem: "元の項目",
  cause: FIELD_LABELS.causedBy,
  defects: "見つかった不具合",
  product: FIELD_LABELS.productId,
  repository: FIELD_LABELS.repository,
  source: "追加元",
  createdAt: "登録日時",
  updatedAt: "更新日時",
} as const;

/** プロダクトやリポジトリが決まっていないことの言葉。 */
export const UNDECIDED_TEXT = "未定";
