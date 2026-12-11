import type { FactorySettings } from "@/client/features/factory/api/factory-api";

/** 「レビューの呼びかけ」の値。 */
export type ReviewMentionChoice = FactorySettings["reviewMention"];

// 選択肢の名前。値を足したら、型検査が、ここに名前のない値を見つける。
const LABELS: Readonly<Record<ReviewMentionChoice, string>> = {
  self: "自分",
  author: "PR を書いた人",
  both: "自分と PR を書いた人",
  none: "呼ばない",
};

/** 「レビューの呼びかけ」の選択肢。この並びで出す。 */
export const REVIEW_MENTION_OPTIONS: readonly {
  readonly value: ReviewMentionChoice;
  readonly label: string;
}[] = (["self", "author", "both", "none"] as const).map((value) => ({
  value,
  label: LABELS[value],
}));

/**
 * 選択欄が返した文字列を、選択肢の値にする。
 *
 * @param value 選択欄が返した文字列。
 * @returns 選択肢の値。どれでもなければ undefined。
 */
export function parseReviewMention(
  value: string,
): ReviewMentionChoice | undefined {
  return REVIEW_MENTION_OPTIONS.find((option) => option.value === value)?.value;
}
