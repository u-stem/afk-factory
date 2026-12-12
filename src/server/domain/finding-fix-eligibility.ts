/**
 * レビューの指摘を、直してよいかを決める条件。直さずに見送る理由を、1つに絞る。
 *
 * - `finding_fix_off`: 設定の「指摘の自動修正」が切れている
 * - `review_off`: 設定の「PR のレビュー」が切れている
 * - `label_unverified`: レビューを頼んだラベルが、今も付いていると確かめられていない
 * - `head_moved`: PR の先頭が、指摘がレビューした版から動いた(先頭が分からないときも含む)
 * - `approved`: PR が承認済みか、承認を読めない
 * - `auto_merge`: PR に自動マージが設定されているか、読めない
 */
export type FindingDeclineReason =
  | "finding_fix_off"
  | "review_off"
  | "label_unverified"
  | "head_moved"
  | "approved"
  | "auto_merge";

/** 設定とラベルから決まる理由。着手の前に、依頼を選ぶかを決めるのにも使う。 */
type FindingSwitchReason = Extract<
  FindingDeclineReason,
  "finding_fix_off" | "review_off" | "label_unverified"
>;

/** PR の今の状態から決まる理由。 */
type FindingStateReason = Extract<
  FindingDeclineReason,
  "head_moved" | "approved" | "auto_merge"
>;

/**
 * 設定とラベルが、指摘を直してよい状態かを決める。
 *
 * 指摘だけの依頼を、着手の前に選ぶかを決めるのと、人の中身と並んだ指摘を見送らせるかを決めるのが、同じ答えを使う。
 * 2つの入口で、決めが食い違わないようにするため。
 *
 * @param input `findingFixOn` は「指摘の自動修正」、`reviewOn` は「PR のレビュー」の設定。`labelPresent` は、ラベルが今も付いていると確かめられているか。
 * @returns 直してはいけない理由。直してよければ undefined。
 */
export function findingSwitchReason(input: {
  readonly findingFixOn: boolean;
  readonly reviewOn: boolean;
  readonly labelPresent: boolean;
}): FindingSwitchReason | undefined {
  if (!input.findingFixOn) return "finding_fix_off";
  if (!input.reviewOn) return "review_off";
  if (!input.labelPresent) return "label_unverified";
  return undefined;
}

/**
 * PR の先頭と、承認と自動マージが、指摘を直してよい状態かを決める。
 *
 * 読めない値は、安全とは言えないので、見送る側に倒す。
 *
 * @param input `reviewedHeadSha` は指摘がレビューした版。`head` は PR のブランチの今の先頭で、分からなければ undefined。`approved` と `autoMerge` は PR の状態で、読めなければ null。
 * @returns 直してはいけない理由。直してよければ undefined。
 */
export function findingStateReason(input: {
  readonly reviewedHeadSha: string;
  readonly head: string | undefined;
  readonly approved: boolean | null;
  readonly autoMerge: boolean | null;
}): FindingStateReason | undefined {
  if (input.head === undefined || input.head !== input.reviewedHeadSha) {
    return "head_moved";
  }
  if (input.approved !== false) return "approved";
  if (input.autoMerge !== false) return "auto_merge";
  return undefined;
}

/**
 * 指摘を直してよいかを、設定とラベル、先頭と PR の状態のすべてから決める。
 *
 * @param input `findingSwitchReason` と `findingStateReason` の引数を合わせたもの。
 * @returns 直してはいけない最初の理由。設定とラベルを先に数える。直してよければ undefined。
 */
export function findingDeclineReason(
  input: Parameters<typeof findingSwitchReason>[0] &
    Parameters<typeof findingStateReason>[0],
): FindingDeclineReason | undefined {
  return findingSwitchReason(input) ?? findingStateReason(input);
}
