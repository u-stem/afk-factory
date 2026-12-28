import { type LinkOptions, linkOptions } from "@tanstack/react-router";

import {
  ISSUE_CHANGE_ACTION,
  type NextAction,
  nextActionOf,
} from "@/client/features/work-items/lib/next-action";
import { rowReasonOf } from "@/client/features/work-items/lib/row-reason";
import { rowTarget } from "@/client/features/work-items/lib/row-target";
import type { LeftoverIssue, WorkItemSummary } from "@/shared/api-types";
import { ISSUE_CHANGED_ROW_TEXT } from "@/shared/issue-change-text";
import { LEFTOVER_STATE_TITLES } from "@/shared/issue-leftover-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import type { WorkRow, WorkSectionId } from "@/shared/work-rows";
import {
  type WorkState,
  type WorkStateMark,
  workStateOf,
} from "@/shared/work-state";

/** 行に出す状態。終わっていないタスクの状態(`WorkState`)に、終わったサブタスクの「完了」と、中止を足したもの。 */
export type RowState = {
  readonly mark: WorkStateMark | "done" | "canceled";
  readonly label: string;
};

/** 一覧と履歴の行に出すもの。部品は、これを描くだけである。 */
export type RowView = {
  /** 行を見分ける ID。タスクの ID である。 */
  readonly id: string;
  readonly number: number;
  readonly title: string;
  readonly productId: string | null;
  readonly link: LinkOptions;
  /** 行が指すタスクの ID。行のタスクと、リンクが別のタスクを開くなら、そのタスク。詳細から戻ったときに、行を見つけるのに使う。 */
  readonly itemIds: readonly string[];
  /** 自分の行を持つサブタスクの、親の題。題の前の印に添える。 */
  readonly parentTitle: string | undefined;
  readonly state: RowState | undefined;
  /** 親の、サブタスクの進み具合。進んでいる親では、状態の代わりに出す。`ended` は、親が終わったか。終わった親では、数だけを、状態(中止)の隣に出す。 */
  readonly progress: {
    readonly done: number;
    readonly total: number;
    readonly ended: boolean;
  } | null;
  readonly reason: string | undefined;
  /** これから来る開始日時の文。 */
  readonly starts: string | undefined;
  readonly action: NextAction | undefined;
  /** 親の下に、初めから出すサブタスク。 */
  readonly children: readonly RowView[];
  /** 親を開いたときに出す、サブタスクのすべて。親でなければ空。 */
  readonly allChildren: readonly RowView[];
};

const FINISHED_STATES: ReadonlyMap<string, RowState> = new Map([
  ["done", { mark: "done", label: STATUS_LABELS.done }],
  ["canceled", { mark: "canceled", label: STATUS_LABELS.canceled }],
] as const);

const NEXT_CHILD: RowState = { mark: "waiting", label: STATUS_LABELS.todo };

function runsLink(id: string): LinkOptions {
  return linkOptions({ to: "/items/$id/runs", params: { id } });
}

const EMPTY_PARTS = {
  parentTitle: undefined,
  state: undefined,
  progress: null,
  reason: undefined,
  starts: undefined,
  action: undefined,
  children: [],
  allChildren: [],
} as const satisfies Partial<RowView>;

/** 行を決めるのに使う、終わっていないほかのタスクと時刻。 */
export type RowContext = {
  /** 終わっていないタスクを、ID から引く表。親を開いたときの、サブタスクの状態に使う。 */
  readonly items: ReadonlyMap<string, WorkItemSummary>;
  readonly now: number;
  /** 直しの上限(`直し 1/2` の分母)。分からなければ undefined。 */
  readonly fixLimit: number | undefined;
};

// 親の下に並べるサブタスクの行。どのタスクの一部かは、並びが言う。
function childView(child: WorkItemSummary, context: RowContext): RowView {
  const state: WorkState | undefined = workStateOf(child, {
    fixLimit: context.fixLimit,
  });
  return {
    ...EMPTY_PARTS,
    id: child.id,
    number: child.number,
    title: child.title,
    productId: child.productId,
    link: rowTarget(child),
    itemIds: [child.id],
    state: state ?? (child.status === "todo" ? NEXT_CHILD : undefined),
    ...reasonParts(child, child.issueChanged, context),
    action: actionOr(nextActionOf(child), child.issueChanged),
  };
}

// 元の Issue の変化は、タスクを止めないので、ほかにすることがないときだけ、次にすることにする。
function actionOr(
  action: NextAction | undefined,
  issueChanged: boolean,
): NextAction | undefined {
  return action ?? (issueChanged ? ISSUE_CHANGE_ACTION : undefined);
}

// 進まない理由に、元の Issue が変わったことを続ける。状態とは別の事実なので、ほかの文があっても言う。
function reasonText(
  text: string | undefined,
  issueChanged: boolean,
): string | undefined {
  if (!issueChanged) return text;
  return text === undefined
    ? ISSUE_CHANGED_ROW_TEXT
    : `${text} · ${ISSUE_CHANGED_ROW_TEXT}`;
}

function reasonParts(
  item: WorkItemSummary,
  issueChanged: boolean,
  { now }: RowContext,
): Pick<RowView, "reason" | "starts"> {
  const { text, starts } = rowReasonOf(item, now);
  return { reason: reasonText(text, issueChanged), starts };
}

// 親を開いたときの、サブタスクのすべて。終わったものは一覧にないので、親が持つリンクから作る。
function allChildrenOf(
  parent: WorkItemSummary,
  context: RowContext,
): readonly RowView[] {
  return (parent.children ?? []).map((link) => {
    const open = context.items.get(link.id);
    return open === undefined
      ? {
          ...EMPTY_PARTS,
          id: link.id,
          number: link.number,
          title: link.title,
          productId: parent.productId,
          link: runsLink(link.id),
          itemIds: [link.id],
          state: FINISHED_STATES.get(link.status),
        }
      : childView(open, context);
  });
}

/**
 * 終わっていない仕事の行に出すものを決める。
 *
 * 要対応の行は、レビューか監査が番を引き受けていれば、その結果へ移る。次にすることが、そこにあるためである。
 *
 * @param row 仕事の行(`workListOf`)。
 * @param section 行が並ぶ区切り。監査が動いている、終わった仕事なら `finished`。
 * @param context 一覧のほかのタスクと時刻。
 */
export function openRowView(
  { work, item, parent, issueChanged, children }: WorkRow<WorkItemSummary>,
  section: WorkSectionId | "finished",
  context: RowContext,
): RowView {
  const attached = work.id !== item.id;
  const needed =
    section === "turn" || section === "todo" ? nextActionOf(item) : undefined;
  // 元の Issue の変化は、仕事の詳細が伝える。動いているレビューの詳細には、出ない。
  const opensWork =
    section === "finished" ||
    (attached && needed === undefined && issueChanged);
  const { childrenProgress: progress } = item;
  const allChildren = allChildrenOf(item, context);
  return {
    id: work.id,
    number: work.number,
    title: work.title,
    productId: work.productId,
    link: opensWork ? runsLink(work.id) : rowTarget(item),
    itemIds: [
      work.id,
      ...(attached ? [item.id] : []),
      // 終わったサブタスクは、一覧に自分の行を持たない。閉じたまま詳細から戻ったときは、親の行がフォーカスを受ける。
      ...allChildren
        .filter(({ id }) => !context.items.has(id))
        .map(({ id }) => id),
    ],
    parentTitle: parent?.title,
    state: workStateOf(item, { fixLimit: context.fixLimit, attached }),
    progress: progress === null ? null : pickProgress(progress),
    // 待つだけの親の、失敗したサブタスクは、要対応に並ぶ。親の行では、もう一度言わない。
    ...(progress !== null && section !== "turn"
      ? { reason: reasonText(undefined, issueChanged), starts: undefined }
      : reasonParts(item, issueChanged, context)),
    action: actionOr(needed, issueChanged),
    children: children.map((child) => childView(child.item, context)),
    allChildren,
  };
}

function pickProgress({
  done,
  total,
}: {
  readonly done: number;
  readonly total: number;
}): RowView["progress"] {
  return { done, total, ended: false };
}

// 終わった親の、サブタスクの数。開けるサブタスクだけを数える。1つもなければ、開くものがない。
function endedProgress(
  children: readonly RowView[],
  done: number,
): RowView["progress"] {
  return children.length === 0
    ? null
    : { done, total: children.length, ended: true };
}

/**
 * 終わった仕事の行に出すものを決める。
 *
 * 中止だけを、状態として出す。完了は、いつもの終わり方なので言わない。
 * サブタスクに分けた親は、サブタスクを閉じて持つ。親がまだ終わっていなければ、進み具合を出す。
 *
 * @param item 終わった仕事のタスク。サブタスクをまとめた仕事では、親である。
 * @param context 終わっていないほかのタスクと時刻。終わっていない親を開いたときの、サブタスクの状態に使う。
 */
export function finishedRowView(
  item: WorkItemSummary,
  context: RowContext,
): RowView {
  const ended = item.status === "done" || item.status === "canceled";
  const { childrenProgress: progress } = item;
  const children = allChildrenOf(item, context);
  const familyParts =
    progress === null
      ? {}
      : ended
        ? {
            progress: endedProgress(children, progress.done),
            allChildren: children.map((child) =>
              child.state?.mark === "done"
                ? { ...child, state: undefined }
                : child,
            ),
          }
        : { progress: pickProgress(progress), allChildren: children };
  return {
    ...EMPTY_PARTS,
    ...familyParts,
    id: item.id,
    number: item.number,
    title: item.title,
    productId: item.productId,
    link: rowTarget(item),
    // 閉じたサブタスクの詳細から戻ったときは、親の行がフォーカスを受ける。
    itemIds: [item.id, ...children.map(({ id }) => id)],
    parentTitle: item.parent?.title,
    state:
      item.status === "canceled" ? FINISHED_STATES.get("canceled") : undefined,
  };
}

/**
 * 元の Issue が残っている、終わったタスクの行に出すものを決める。要対応の末尾に並べる。
 *
 * @param item 元の Issue が残っているタスク。
 */
export function leftoverRowView(item: LeftoverIssue): RowView {
  return {
    ...EMPTY_PARTS,
    id: item.id,
    number: item.number,
    title: item.title,
    productId: item.productId,
    link: runsLink(item.id),
    itemIds: [item.id],
    reason: LEFTOVER_STATE_TITLES[item.issueLeftover.state],
    action: { label: "残すか選ぶ", target: { kind: "item" } },
  };
}
