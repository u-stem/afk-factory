import { BLOCKED_BY_LABEL } from "@/shared/blocked-by-label";
import { totalCostText } from "@/shared/total-cost-text";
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
 * サブ項目の完了の数と、サブ項目の数の文。
 *
 * @param progress サブ項目の進み具合。
 * @returns 「2 / 4 完了」の形の文。
 */
export function childrenCountText({
  done,
  total,
}: Pick<ChildrenProgressText, "done" | "total">): string {
  return `${done} / ${total} 完了`;
}

/**
 * 親の詳細の「サブ項目」の見出しに添える文。サブ項目の進み具合に、サブ項目にかかった費用の合計を続ける。
 *
 * 費用を添えるのは、親の実行の金額が、分ける前の分だけだからである。ないと、サブ項目を1つずつ開いて足すことになる。
 *
 * @param progress サブ項目の進み具合。
 * @param children サブ項目のすべて。ごみ箱のサブ項目も含む。
 * @returns 「2 / 4 完了 · 合計 $56.43」の形の文。費用がまだなければ、進み具合だけの文。
 */
export function childrenHeadingText(
  progress: ChildrenProgressText,
  children: Parameters<typeof totalCostText>[0],
): string {
  const counted = childrenCountText(progress);
  const total = totalCostText(children);
  return total === undefined ? counted : `${counted} · ${total}`;
}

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
 * 親のサブ項目の行に添える、今このサブ項目を止めている項目の文。
 *
 * @param blockedBy 止めている項目の番号。順番の順。欄を持たない古いサーバーでは undefined である。
 * @returns 「ブロック元: AFK-21、AFK-22」の形の文。止まっていないか、番号が分からなければ undefined。
 */
export function childBlockedByText(
  blockedBy: readonly number[] | undefined,
): string | undefined {
  return blockedBy === undefined || blockedBy.length === 0
    ? undefined
    : `${BLOCKED_BY_LABEL}: ${blockedBy.map(workItemRef).join("、")}`;
}
