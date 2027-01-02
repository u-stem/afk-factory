import type { CloseReason, Run } from "@/shared/api-types";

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

const CLOSED_OVER_MCP_TEXT = "MCP から PR を閉じました。";

/**
 * MCP の入口が PR を閉じた実行の回に添える行を返す。画面の回と `afktory show` が、同じ文を出す。
 *
 * @param run 実行。`closeEntry` は、PR を閉じた入口。欄を持たない古いサーバーでは undefined で、行を出さない。
 * @returns 出す行。MCP の入口が閉じていなければ空。
 */
export function closedOverMcpLines(run: {
  readonly closeEntry?: Run["closeEntry"] | undefined;
}): readonly string[] {
  return run.closeEntry === "mcp" ? [CLOSED_OVER_MCP_TEXT] : [];
}
