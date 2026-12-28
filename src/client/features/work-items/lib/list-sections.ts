import type { ListScope } from "@/client/features/work-items/lib/list-scope";
import {
  finishedRowView,
  leftoverRowView,
  openRowView,
  type RowView,
} from "@/client/features/work-items/lib/row-view";
import type { LeftoverIssue, WorkItemSummary } from "@/shared/api-types";
import type { SectionFactory } from "@/shared/work-item-sections";
import {
  WORK_SECTION_LABELS,
  workListOf,
  type WorkSectionId,
  workSectionNote,
} from "@/shared/work-rows";

/** 一覧の区切り。終わっていない仕事の区切りに、最近終了したものを足したもの。 */
export type ListSectionId = WorkSectionId | "recent";

/** 一覧の区切りの見出し。上から並べる順に持つ。 */
export const LIST_SECTION_LABELS = {
  ...WORK_SECTION_LABELS,
  recent: "最近終了したもの",
} as const satisfies Record<ListSectionId, string>;

/** 最近終了したものに並べる数。 */
export const RECENT_COUNT = 5;

/** 一覧の1つの区切りに出すもの。 */
export type ListSection = {
  readonly id: ListSectionId;
  readonly views: readonly RowView[];
  /** 見出しの横に添える、いつもと違うことの文。 */
  readonly note: string | undefined;
};

/**
 * 一覧に出す区切りと行を決める。行のない区切りは返さない。
 *
 * 元の Issue が残っているタスクは、要対応の末尾に並べる。仕事は終わっていて、ほかの出番より急がないためである。
 * そのタスクの監査が人の番なら、監査は自分の行を持つ。1行にすると、どちらかが見えなくなるためである。
 * 監査が動いている終わった仕事は、最近終了したものに並べる。新しいものに入っていなければ、末尾に足す。
 * 上の区切りに並ぶ仕事は、最近終了したものに重ねない。
 *
 * フィルターは、仕事ごとに当てる。親かサブタスクか、行に入れたレビューか監査のどれかが当たれば、その行を並べる。
 *
 * @param input `items` は、終わっていないタスクのすべて(画面の並び順)。絞るのは、行を組み立てた後である。
 *   `recent` は、絞った範囲の、終わった新しい順の仕事。並べる数(`RECENT_COUNT`)より多く渡すと、上の区切りに並ぶ分を埋める。`leftovers` は、絞った範囲の、元の Issue が残っているタスク。
 *   `scope` は、一覧に並べる範囲。`scope.matches` は、残っている元の Issue のタスクも含む。
 */
export function listSectionsOf({
  items,
  recent,
  leftovers,
  scope: { productId, matches },
  now,
  fixLimit,
  factory,
}: {
  readonly items: readonly WorkItemSummary[];
  readonly recent: readonly WorkItemSummary[];
  readonly leftovers: readonly LeftoverIssue[];
  readonly scope: ListScope;
  readonly now: number;
  readonly fixLimit: number | undefined;
  readonly factory: SectionFactory | undefined;
}): readonly ListSection[] {
  const context = {
    items: new Map(items.map((item) => [item.id, item])),
    now,
    fixLimit,
  };
  const inProduct = (one: { readonly productId: string | null }) =>
    productId === undefined || one.productId === productId;
  // レビューと監査は、元のタスクの行に入るので、行の ID からは引けない。
  const attached = Map.groupBy(items, ({ origin }) => origin?.id);
  const inScope = (view: RowView) =>
    inProduct(view) &&
    (matches === undefined ||
      [
        ...view.itemIds,
        ...view.allChildren.map(({ id }) => id),
        ...(attached.get(view.id) ?? []).map(({ id }) => id),
      ].some((id) => matches.has(id)));
  // ファクトリーが閉じている途中の Issue には、人が選ぶことがない。
  const asking = leftovers.filter(
    ({ issueLeftover }) => issueLeftover.state !== "closing",
  );
  const askingIds = new Set(asking.map(({ id }) => id));
  const list = workListOf(items, now);
  const open = new Map(
    list.sections.map(({ id, rows }) => [
      id,
      rows
        .map((row) =>
          askingIds.has(row.work.id) ? { ...row, work: row.item } : row,
        )
        .map((row) => openRowView(row, id, context))
        .filter(inScope),
    ]),
  );
  const auditing = new Map(
    list.auditing
      .map((row) => openRowView(row, "finished", context))
      .map((view) => [view.id, view]),
  );
  const above = {
    turn: [
      ...(open.get("turn") ?? []),
      ...asking.map(leftoverRowView).filter(inScope),
    ],
    live: open.get("live") ?? [],
    todo: open.get("todo") ?? [],
    held: open.get("held") ?? [],
  };
  const aboveIds = new Set(
    Object.values(above).flatMap((views) => views.map(({ id }) => id)),
  );
  const rest = recent.filter(({ id }) => !aboveIds.has(id));
  // どれも上に並んでいるときは、重ねて並べる。履歴への道が、この区切りにしかないためである。
  const finished = (rest.length === 0 ? recent : rest)
    .slice(0, RECENT_COUNT)
    .map((item) => auditing.get(item.id) ?? finishedRowView(item, context));
  const listed = new Set(finished.map(({ id }) => id));
  const views = {
    ...above,
    recent: [
      ...finished,
      ...[...auditing.values()].filter(
        (view) =>
          inScope(view) && !listed.has(view.id) && !aboveIds.has(view.id),
      ),
    ],
  };
  const ids = (["turn", "live", "todo", "held"] as const).filter(
    (id) => views[id].length > 0,
  );
  return [
    ...ids.map((id) => ({
      id,
      views: views[id],
      note: workSectionNote(ids, id, items.filter(inProduct), factory),
    })),
    ...(views.recent.length === 0
      ? []
      : [{ id: "recent" as const, views: views.recent, note: undefined }]),
  ];
}
