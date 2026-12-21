/**
 * 子の完了待ちの親の、子の進み具合。サーバーの `ChildrenProgress`(src/server/domain/work-item-split.ts)と同じ形である。
 *
 * - `done`: 完了の子の数。ごみ箱の子は数えない
 * - `total`: 子の数。ごみ箱の子も数える
 * - `stalled`: ごみ箱にない、失敗か中止の子があるか
 * - `trashed`: ごみ箱の子があるか
 */
export type ChildrenProgressText = {
  readonly done: number;
  readonly total: number;
  readonly stalled: boolean;
  readonly trashed: boolean;
};

/** 子の進み具合を持つ項目。子の完了待ちの親だけが持つ。ほかの項目と、持たない場所では null か undefined。 */
export type ChildrenProgressField = {
  readonly childrenProgress?: ChildrenProgressText | null | undefined;
};

// 自動では親を完了にしない理由ごとの、補足の文。人が決めることを言う。
const HOLD_TEXTS = {
  stalled: "失敗か中止の子があるため、自動では完了にしません",
  trashed: "ごみ箱の子があるため、自動では完了にしません",
  both: "失敗か中止の子と、ごみ箱の子があるため、自動では完了にしません",
} as const;

/**
 * 自動では親を完了にしない理由の文。失敗か中止の子か、ごみ箱の子があるときに出す。
 *
 * @param progress 子の進み具合。
 * @returns 1文。どちらの子もなければ undefined。
 */
export function childrenHoldText(
  progress: ChildrenProgressText,
): string | undefined {
  if (progress.stalled && progress.trashed) return HOLD_TEXTS.both;
  if (progress.stalled) return HOLD_TEXTS.stalled;
  if (progress.trashed) return HOLD_TEXTS.trashed;
  return undefined;
}

/**
 * 子の完了待ちの親の行の補足に出す、子の進み具合の文。
 *
 * 失敗か中止の子か、ごみ箱の子があれば、そのことを続ける(`childrenHoldText`)。
 *
 * @param progress 子の進み具合。
 * @returns 「子 2 / 4 完了」の形の文。
 */
export function childrenProgressText(progress: ChildrenProgressText): string {
  const counted = `子 ${progress.done} / ${progress.total} 完了`;
  const hold = childrenHoldText(progress);
  return hold === undefined ? counted : `${counted}。${hold}`;
}

/**
 * 子の完了待ちの親が、人に知らせる問題(失敗か中止の子か、ごみ箱の子)を持つかを答える。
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
    item.childrenProgress != null &&
    childrenHoldText(item.childrenProgress) !== undefined
  );
}
