import { workItemRef } from "@/shared/work-item-ref";

/**
 * サブ項目の完了待ちの親の、サブ項目の進み具合。サーバーの `ChildrenProgress`(src/server/domain/work-item-split.ts)と同じ形である。
 *
 * - `done`: 完了のサブ項目の数。ごみ箱のサブ項目は数えない
 * - `total`: サブ項目の数。ごみ箱のサブ項目も数える
 * - `stalled`: ごみ箱にない、失敗か中止のサブ項目があるか
 * - `trashed`: ごみ箱のサブ項目があるか
 */
export type ChildrenProgressText = {
  readonly done: number;
  readonly total: number;
  readonly stalled: boolean;
  readonly trashed: boolean;
};

/** サブ項目の進み具合を持つ項目。サブ項目の完了待ちの親だけが持つ。ほかの項目と、持たない場所では null か undefined。 */
export type ChildrenProgressField = {
  readonly childrenProgress?: ChildrenProgressText | null | undefined;
};

// 自動では親を完了にしない理由ごとの、補足の文。人が決めることを言う。
const HOLD_TEXTS = {
  stalled: "失敗か中止のサブ項目があるため、自動では完了にしません",
  trashed: "ごみ箱のサブ項目があるため、自動では完了にしません",
  both: "失敗か中止のサブ項目と、ごみ箱のサブ項目があるため、自動では完了にしません",
} as const;

/**
 * 自動では親を完了にしない理由の文。失敗か中止のサブ項目か、ごみ箱のサブ項目があるときに出す。
 *
 * @param progress サブ項目の進み具合。
 * @returns 1文。どちらのサブ項目もなければ undefined。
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
 * サブ項目の完了待ちの親の行の補足に出す、サブ項目の進み具合の文。
 *
 * 失敗か中止のサブ項目か、ごみ箱のサブ項目があれば、そのことを続ける(`childrenHoldText`)。
 *
 * @param progress サブ項目の進み具合。
 * @returns 「サブ項目 2 / 4 完了」の形の文。
 */
export function childrenProgressText(progress: ChildrenProgressText): string {
  const counted = `サブ項目 ${childrenCountText(progress)}`;
  const hold = childrenHoldText(progress);
  return hold === undefined ? counted : `${counted}。${hold}`;
}

/**
 * サブ項目の完了待ちの親が、人に知らせる問題(失敗か中止のサブ項目か、ごみ箱のサブ項目)を持つかを答える。
 *
 * 持つ親だけが、一覧の要対応のタブに並ぶ。
 *
 * @param item 項目の状態と、サブ項目の進み具合。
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
 * サブ項目の完了の数と、サブ項目の数の文。親の詳細の「サブ項目」の見出しの横と、一覧の行の補足が使う。
 *
 * @param progress サブ項目の進み具合。
 * @returns 「2 / 4 完了」の形の文。
 */
export function childrenCountText(
  progress: Pick<ChildrenProgressText, "done" | "total">,
): string {
  return `${progress.done} / ${progress.total} 完了`;
}

/** サブ項目に分けた親のサブ項目の1件の、順番と、頼る前のサブ項目の順番と、項目の番号。 */
export type ChildOrderLink = {
  readonly number: number;
  readonly order: number;
  readonly dependsOn: readonly number[];
};

/**
 * サブ項目を止めている項目のうち、PR がまだマージされていない項目の番号を選ぶ。
 *
 * @param blocks 詳細の応答の `siblingBlocks`。分けたサブ項目でなければ null。欄を持たない古いサーバーでは undefined である。
 * @returns 順番の順の番号。止めている項目が分からなければ undefined。
 */
export function unmergedBlockerNumbers(
  blocks:
    | {
        readonly blockedBy: readonly {
          readonly number: number;
          readonly merged: boolean;
        }[];
      }
    | null
    | undefined,
): readonly number[] | undefined {
  return blocks?.blockedBy.flatMap(({ number, merged }) =>
    merged ? [] : [number],
  );
}

/**
 * 前のサブ項目の PR のマージを待って、止まっていることの文。どの項目が止めているかを、番号で言う。
 *
 * @param blockedBy 止めている項目の番号。順番の順。
 * @returns 「AFK-21、AFK-22 のマージを待っています」の形の文。番号が分からなければ undefined。
 */
export function blockedByText(
  blockedBy: readonly number[] | undefined,
): string | undefined {
  return blockedBy === undefined || blockedBy.length === 0
    ? undefined
    : `${blockedBy.map(workItemRef).join("、")} のマージを待っています`;
}

/**
 * サブ項目が頼る前のサブ項目の文。前のサブ項目は、項目の番号で言う。
 *
 * 兄弟に見つからない順番は、完全に消したサブ項目なので、言わない(着手でも待たない。`predecessorsMerged`)。
 *
 * @param child サブ項目の、頼る前のサブ項目の順番。
 * @param siblings 同じ親のサブ項目。
 * @returns 「AFK-21、AFK-22 の後」の形の文。頼るサブ項目がないか、どれも見つからなければ undefined。
 */
export function childDependsText(
  child: Pick<ChildOrderLink, "dependsOn">,
  siblings: readonly ChildOrderLink[],
): string | undefined {
  const numbers = [...new Set(child.dependsOn)]
    .toSorted((a, b) => a - b)
    .flatMap((order) => {
      const before = siblings.find((sibling) => sibling.order === order);
      return before === undefined ? [] : [workItemRef(before.number)];
    });
  return numbers.length === 0 ? undefined : `${numbers.join("、")} の後`;
}
