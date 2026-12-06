import type { CloseReason } from "@/client/features/work-items/api/work-items-api";

/**
 * PR を閉じた理由の並び。画面の選択肢と、`bun run metrics` の表を、この順に並べる。
 *
 * サーバーの `CLOSE_REASONS`(`src/server/domain/run.ts`)と同じ順にする。
 */
export const CLOSE_REASONS: readonly CloseReason[] = [
  "intent",
  "approach",
  "defect",
  "too_big",
  "other",
];

/** PR を閉じた理由の表示名。 */
export const CLOSE_REASON_LABELS = {
  intent: "意図違い",
  approach: "方針違い",
  defect: "不具合",
  too_big: "大きすぎる",
  other: "その他",
} as const satisfies Record<CloseReason, string>;

/**
 * 選択肢の値を、PR を閉じた理由にする。
 *
 * @param value 選択肢の値。
 * @returns 理由。知らない値なら undefined。
 */
export function toCloseReason(value: string): CloseReason | undefined {
  return CLOSE_REASONS.find((reason) => reason === value);
}
