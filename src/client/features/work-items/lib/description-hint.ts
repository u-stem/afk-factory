import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";

// 実装する種別に共通の、終わりの1文。
const CONDITIONS = "できたと言える条件も書くと、質問されずに進みます。";

const HINTS = {
  feature: `何を、なぜ変えるか。\n${CONDITIONS}`,
  bug: `再現の手順、今の動き、期待する動き。\n${CONDITIONS}`,
  chore: `何を、なぜ変えるか。\n${CONDITIONS}`,
  setup: "何のためにこのリポジトリを使えるようにするか。",
  investigation: "調べて答えを出したいことと、その理由。",
  // レビューの説明は、人が書かない。
  review: "",
} as const satisfies Record<WorkItemKind, string>;

/**
 * スマホの入力の画面で、空の説明の欄に薄く出す、書くことの案内。
 *
 * 言うことは、種別のテンプレート(`descriptionTemplate`)の最初の節と揃える。
 *
 * @param kind タスクの種別。
 */
export function descriptionHint(kind: WorkItemKind): string {
  return HINTS[kind];
}
