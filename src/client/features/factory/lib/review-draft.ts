import type { FactorySettings } from "@/client/features/factory/api/factory-api";

/** 「レビューの書き方」の値。 */
export type ReviewDraftChoice = FactorySettings["reviewDraft"];

// 選択肢の名前と、選んだときに何が起きるか。値を足したら、型検査が、ここに説明のない値を見つける。
const CHOICES: Readonly<
  Record<
    ReviewDraftChoice,
    { readonly label: string; readonly description: string }
  >
> = {
  all: {
    label: "すべて下書き",
    description:
      "すべてのレビューを、送らない下書きで書きます。あなたの PR も含みます。GitHub で読んで、あなたが送ります。",
  },
  others: {
    label: "ほかの人の PR は下書き",
    description:
      "ほかの人の PR と、フォークの PR は、送らない下書きで書きます。あなたが書いた同じリポジトリの PR は、すぐ送ります。",
  },
  none: {
    label: "すべてすぐ送る",
    description:
      "すべてのレビューを、すぐ送ります。ほかの人の PR にも、あなたが読む前に、レビューが載ります。",
  },
};

/** 「レビューの書き方」の選択肢。この並びで出す。厳しい方から並べる。 */
export const REVIEW_DRAFT_OPTIONS: readonly {
  readonly value: ReviewDraftChoice;
  readonly label: string;
  readonly description: string;
}[] = (["all", "others", "none"] as const).map((value) => ({
  value,
  ...CHOICES[value],
}));

/**
 * 選択欄が返した文字列を、選択肢の値にする。
 *
 * @param value 選択欄が返した文字列。
 * @returns 選択肢の値。どれでもなければ undefined。
 */
export function parseReviewDraft(value: string): ReviewDraftChoice | undefined {
  return REVIEW_DRAFT_OPTIONS.find((option) => option.value === value)?.value;
}
