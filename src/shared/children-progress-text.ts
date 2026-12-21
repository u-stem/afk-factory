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
  const counted = `子 ${childrenCountText(progress)}`;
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

/**
 * 子の完了の数と、子の数の文。親の詳細の「子の作業項目」の見出しの横と、一覧の行の補足が使う。
 *
 * @param progress 子の進み具合。
 * @returns 「2 / 4 完了」の形の文。
 */
export function childrenCountText(
  progress: Pick<ChildrenProgressText, "done" | "total">,
): string {
  return `${progress.done} / ${progress.total} 完了`;
}

/** 子に分けた親の子の1件の、順番と、頼る前の子の順番と、項目の番号。 */
export type ChildOrderLink = {
  readonly number: number;
  readonly order: number;
  readonly dependsOn: readonly number[];
};

/**
 * 子が頼る前の子の文。前の子は、項目の番号で言う。
 *
 * 兄弟に見つからない順番は、完全に消した子なので、言わない(着手でも待たない。`predecessorsMerged`)。
 *
 * @param child 子の、頼る前の子の順番。
 * @param siblings 同じ親の子。
 * @returns 「#21、#22 の後」の形の文。頼る子がないか、どれも見つからなければ undefined。
 */
export function childDependsText(
  child: Pick<ChildOrderLink, "dependsOn">,
  siblings: readonly ChildOrderLink[],
): string | undefined {
  const numbers = [...new Set(child.dependsOn)]
    .toSorted((a, b) => a - b)
    .flatMap((order) => {
      const before = siblings.find((sibling) => sibling.order === order);
      return before === undefined ? [] : [`#${before.number}`];
    });
  return numbers.length === 0 ? undefined : `${numbers.join("、")} の後`;
}
