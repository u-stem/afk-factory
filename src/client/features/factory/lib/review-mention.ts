import type { FactorySettings } from "@/client/features/factory/api/factory-api";

/** 「レビューの呼びかけ」の値。 */
export type ReviewMentionChoice = FactorySettings["reviewMention"];

// 選択肢の名前と、選んだときに何が起きるか。値を足したら、型検査が、ここに説明のない値を見つける。
const CHOICES: Readonly<
  Record<
    ReviewMentionChoice,
    { readonly label: string; readonly description: string }
  >
> = {
  self: {
    label: "自分",
    description: "あなただけを呼びます。",
  },
  author: {
    label: "PR を書いた人",
    description:
      "PR を書いた人を呼びます。その人に、通知が届きます。あなたの PR では、あなただけを呼びます。",
  },
  both: {
    label: "自分と PR を書いた人",
    description:
      "あなたと、PR を書いた人を呼びます。PR を書いた人に、通知が届きます。あなたの PR では、あなただけを呼びます。",
  },
  none: {
    label: "呼ばない",
    description: "だれも呼びません。あなたの PR でも、同じです。",
  },
};

/** 「レビューの呼びかけ」の選択肢。この並びで出す。 */
export const REVIEW_MENTION_OPTIONS: readonly {
  readonly value: ReviewMentionChoice;
  readonly label: string;
  readonly description: string;
}[] = (["self", "author", "both", "none"] as const).map((value) => ({
  value,
  ...CHOICES[value],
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
