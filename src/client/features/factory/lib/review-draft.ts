import type { FactorySettings } from "@/client/features/factory/api/factory-api";

/** 「レビューの投稿方法」の値。 */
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
      "すべてのレビューを下書きにします。あなたの PR も含みます。あなたが GitHub で読んで送信します。",
  },
  others: {
    label: "ほかの人の PR は下書き",
    description:
      "ほかの人の PR とフォークの PR は下書きにします。あなたが書いた同じリポジトリの PR はすぐに送信します。",
  },
  none: {
    label: "すべてすぐに送信",
    description:
      "すべてのレビューをすぐに送信します。ほかの人の PR にも、あなたが読む前にレビューが載ります。",
  },
};

/** 「レビューの投稿方法」の選択肢。この並びで出す。厳しい方から並べる。 */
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
