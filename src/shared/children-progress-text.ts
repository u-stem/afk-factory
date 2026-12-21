/**
 * 子の完了待ちの親の、子の進み具合。サーバーの `ChildrenProgress`(src/server/domain/work-item-split.ts)と同じ形である。
 *
 * - `done`: 完了の子の数
 * - `total`: 子の数
 * - `stalled`: 失敗か中止の子があるか
 */
export type ChildrenProgressText = {
  readonly done: number;
  readonly total: number;
  readonly stalled: boolean;
};

/** 子の進み具合を持つ項目。子の完了待ちの親だけが持つ。ほかの項目と、持たない場所では null か undefined。 */
export type ChildrenProgressField = {
  readonly childrenProgress?: ChildrenProgressText | null | undefined;
};

/** 失敗か中止の子があるときの、補足の文。自動では親を完了にしないので、人が決めることを言う。 */
export const CHILDREN_STALLED_TEXT =
  "失敗か中止の子があるため、自動では完了にしません";

/**
 * 子の完了待ちの親の行の補足に出す、子の進み具合の文。
 *
 * 失敗か中止の子があれば、そのことを続ける(`CHILDREN_STALLED_TEXT`)。
 *
 * @param progress 子の進み具合。
 * @returns 「子 2 / 4 完了」の形の文。
 */
export function childrenProgressText(progress: ChildrenProgressText): string {
  const counted = `子 ${progress.done} / ${progress.total} 完了`;
  return progress.stalled ? `${counted}。${CHILDREN_STALLED_TEXT}` : counted;
}

/**
 * 子の完了待ちの親が、人に知らせる問題(失敗か中止の子)を持つかを答える。
 *
 * 持つ親だけが、一覧の要対応のタブに並ぶ。
 *
 * @param item 項目の状態と、子の進み具合。
 */
export function childrenStalled(
  item: { readonly status: string } & ChildrenProgressField,
): boolean {
  return (
    item.status === "awaiting_children" &&
    item.childrenProgress?.stalled === true
  );
}
