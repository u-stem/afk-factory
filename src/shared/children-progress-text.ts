import { BLOCKED_BY_LABEL } from "@/shared/blocked-by-label";
import { totalCostText } from "@/shared/total-cost-text";
import { workItemRef } from "@/shared/work-item-ref";

/**
 * サブタスクの完了待ちの親の、サブタスクの進み具合。サーバーの `ChildrenProgress`(src/server/domain/work-item-split.ts)と同じ形である。
 *
 * - `done`: 完了のサブタスクの数。ごみ箱のサブタスクは数えない
 * - `total`: サブタスクの数。ごみ箱のサブタスクも数える
 * - `stalled`: ごみ箱にない、失敗か中止のサブタスクがあるか
 * - `trashed`: ごみ箱のサブタスクがあるか
 */
export type ChildrenProgressText = {
  readonly done: number;
  readonly total: number;
  readonly stalled: boolean;
  readonly trashed: boolean;
};

/** サブタスクの進み具合を持つタスク。サブタスクの完了待ちの親だけが持つ。ほかのタスクと、持たない場所では null か undefined。 */
export type ChildrenProgressField = {
  readonly childrenProgress?: ChildrenProgressText | null | undefined;
};

// 自動では親を完了にしない理由ごとの、補足の文。人が決めることを言う。
const HOLD_TEXTS = {
  stalled: "失敗か中止のサブタスクがあるため、自動では完了にしません",
  trashed: "ごみ箱のサブタスクがあるため、自動では完了にしません",
  both: "失敗か中止のサブタスクと、ごみ箱のサブタスクがあるため、自動では完了にしません",
} as const;

/**
 * 自動では親を完了にしない理由の文。失敗か中止のサブタスクか、ごみ箱のサブタスクがあるときに出す。
 *
 * @param progress サブタスクの進み具合。
 * @returns 1文。どちらのサブタスクもなければ undefined。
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
 * サブタスクの完了待ちの親の行の補足に出す、サブタスクの進み具合の文。
 *
 * 失敗か中止のサブタスクか、ごみ箱のサブタスクがあれば、そのことを続ける(`childrenHoldText`)。
 *
 * @param progress サブタスクの進み具合。
 * @returns 「サブタスク 2 / 4 完了」の形の文。
 */
export function childrenProgressText(progress: ChildrenProgressText): string {
  const counted = `サブタスク ${childrenCountText(progress)}`;
  const hold = childrenHoldText(progress);
  return hold === undefined ? counted : `${counted}。${hold}`;
}

/**
 * サブタスクの完了待ちの親が、人に知らせる問題(失敗か中止のサブタスクか、ごみ箱のサブタスク)を持つかを答える。
 *
 * 持つ親だけが、一覧の要対応に並ぶ。
 *
 * @param item タスクの状態と、サブタスクの進み具合。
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
 * サブタスクの完了の数と、サブタスクの数の文。
 *
 * @param progress サブタスクの進み具合。
 * @returns 「2 / 4 完了」の形の文。
 */
export function childrenCountText({
  done,
  total,
}: Pick<ChildrenProgressText, "done" | "total">): string {
  return `${done} / ${total} 完了`;
}

/**
 * 親の詳細の「サブタスク」の見出しに添える文。サブタスクの進み具合に、サブタスクにかかった費用の合計を続ける。
 *
 * 費用を添えるのは、親の実行の金額が、分ける前の分だけだからである。ないと、サブタスクを1つずつ開いて足すことになる。
 *
 * @param progress サブタスクの進み具合。
 * @param children サブタスクのすべて。ごみ箱のサブタスクも含む。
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
 * サブタスクを止めているタスクのうち、PR がまだマージされていないタスクの番号を選ぶ。
 *
 * @param blocks 詳細の応答の `siblingBlocks`。分けたサブタスクでなければ null。欄を持たない古いサーバーでは undefined である。
 * @returns 順番の順の番号。止めているタスクが分からなければ undefined。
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
 * 前のサブタスクの PR のマージを待って、止まっていることの文。どのタスクが止めているかを、番号で言う。
 *
 * @param blockedBy 止めているタスクの番号。順番の順。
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
 * 親のサブタスクの行に添える、今このサブタスクを止めているタスクの文。
 *
 * @param blockedBy 止めているタスクの番号。順番の順。欄を持たない古いサーバーでは undefined である。
 * @returns 「ブロック元: AFK-21、AFK-22」の形の文。止まっていないか、番号が分からなければ undefined。
 */
export function childBlockedByText(
  blockedBy: readonly number[] | undefined,
): string | undefined {
  return blockedBy === undefined || blockedBy.length === 0
    ? undefined
    : `${BLOCKED_BY_LABEL}: ${blockedBy.map(workItemRef).join("、")}`;
}
