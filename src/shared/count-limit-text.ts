import type { Factory } from "@/shared/api-types";

/** 設定の API が返す、回数と件数の上限の既定。 */
export type CountLimitValues = Factory["countLimitDefaults"];

/** 回数と件数の上限の、設定の項目名。 */
export type CountLimitKey = keyof CountLimitValues;

/** 上限ごとの、画面の行の題と、欄の単位。題は、設定の変更の履歴の呼び名でもある。 */
export const COUNT_LIMIT_TEXTS = {
  findingFixLimit: { title: "指摘の自動修正を続ける回数", unit: "回" },
  rereviewLimit: { title: "自動の再レビューを続ける回数", unit: "回" },
  ciFixLimit: { title: "CI の失敗の修正の回数", unit: "回" },
  automatedRevisionLimit: {
    title: "人の依頼を挟まない修正の回数",
    unit: "回",
  },
  gateRedoLimit: { title: "要件と設計のやり直しの回数", unit: "回" },
  mockupRedoLimit: { title: "モックアップの直しの回数", unit: "回" },
  mcpOpenItemLimit: { title: "MCP から追加できる数", unit: "件" },
  issueOpenItemLimit: { title: "Issue から追加できる数", unit: "件" },
  pullRequestOpenItemLimit: { title: "PR から追加できる数", unit: "件" },
  reportedInvestigationLimit: { title: "確認待ちの調査の上限", unit: "件" },
  improvementOpenItemLimit: {
    title: "終わっていない再発防止の数",
    unit: "件",
  },
  auditOpenItemLimit: { title: "終わっていない監査の数", unit: "件" },
  auditDailySampleLimit: { title: "監査の抜き取りの1日の数", unit: "件" },
} as const satisfies Readonly<
  Record<CountLimitKey, { readonly title: string; readonly unit: string }>
>;

/**
 * 設定の変更の履歴に出す、回数と件数の上限の項目の呼び名。
 *
 * @returns 項目名ごとの、画面の行と同じ題。
 */
export function countLimitHistoryLabels(): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(COUNT_LIMIT_TEXTS).map(([key, { title }]) => [key, title]),
  );
}

/**
 * 保存した上限が既定と違うときに、欄の下に出す文。
 *
 * @param key 上限の項目。
 * @param saved 保存した上限。
 * @param defaults 既定の上限。
 * @returns 「既定から変更（既定は3回）」の形の文。既定のままなら undefined。
 */
export function countLimitChangedText(
  key: CountLimitKey,
  saved: CountLimitValues,
  defaults: CountLimitValues,
): string | undefined {
  return saved[key] === defaults[key]
    ? undefined
    : `既定から変更（既定は${defaults[key]}${COUNT_LIMIT_TEXTS[key].unit}）`;
}
