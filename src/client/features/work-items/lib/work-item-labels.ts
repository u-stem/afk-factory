import type {
  WorkItemKind,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";

/** 種別の表示名。サーバーの種別が増えたら、型の検査がここの漏れを知らせる。 */
export const KIND_LABELS = {
  feature: "機能",
  bug: "不具合",
  chore: "改善",
} as const satisfies Record<WorkItemKind, string>;

/** 状態の表示名。詳細の属性に使う。一覧の区切りの見出しは `SECTION_LABELS`(run-labels.ts)にある。 */
export const STATUS_LABELS = {
  todo: "待機中",
  on_hold: "保留",
  running: "進行中",
  paused: "一時停止",
  in_review: "確認待ち",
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
