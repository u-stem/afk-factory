import type { CloseReason } from "@/shared/api-types";

/**
 * PR を閉じた理由の並び。画面の選択肢と、`afktory metrics` の表を、この順に並べる。
 *
 * サーバーの `CLOSE_REASONS`(`src/server/domain/run.ts`)を写したものである。
 * 値と順の SSOT はサーバー側にあり、ここは同じ値を同じ順で持つ。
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
