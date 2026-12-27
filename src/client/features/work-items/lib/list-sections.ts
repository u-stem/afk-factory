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
 * 元の Issue が残っている項目は、要対応の末尾に並べる。仕事は終わっていて、ほかの出番より急がないためである。
 * 監査が動いている終わった仕事は、最近終了したものに並べる。新しい5件に入っていなければ、末尾に足す。
 *
 * @param input `items` は、終わっていない項目のすべて(画面の並び順)。プロダクトで絞るのは、行を組み立てた後である。
 *   `recent` は、絞った範囲の、終わった新しい順の項目。`leftovers` は、絞った範囲の、元の Issue が残っている項目。
 *   `productId` は、絞るプロダクトの ID。undefined なら絞らない。
 */
export function listSectionsOf({
  items,
  recent,
  leftovers,
  productId,
  now,
  fixLimit,
  factory,
}: {
  readonly items: readonly WorkItemSummary[];
  readonly recent: readonly WorkItemSummary[];
  readonly leftovers: readonly LeftoverIssue[];
  readonly productId: string | undefined;
  readonly now: number;
  readonly fixLimit: number | undefined;
  readonly factory: SectionFactory | undefined;
}): readonly ListSection[] {
  const context = {
    items: new Map(items.map((item) => [item.id, item])),
    now,
    fixLimit,
  };
  const inScope = (view: RowView) =>
    productId === undefined || view.productId === productId;
  const list = workListOf(items, now);
  const open = new Map(
    list.sections.map(({ id, rows }) => [
      id,
      rows.map((row) => openRowView(row, id, context)).filter(inScope),
    ]),
  );
  const auditing = new Map(
    list.auditing
      .map((row) => openRowView(row, "finished", context))
      .filter(inScope)
      .map((view) => [view.id, view]),
  );
  const finished = recent.map(
    (item) => auditing.get(item.id) ?? finishedRowView(item),
  );
  const listed = new Set(finished.map(({ id }) => id));
  const views = {
    turn: [
      ...(open.get("turn") ?? []),
      // ファクトリーが閉じている途中の Issue には、人が選ぶことがない。
      ...leftovers
        .filter(({ issueLeftover }) => issueLeftover.state !== "closing")
        .map(leftoverRowView),
    ],
    live: open.get("live") ?? [],
    todo: open.get("todo") ?? [],
    held: open.get("held") ?? [],
    recent: [
      ...finished,
      ...[...auditing.values()].filter(({ id }) => !listed.has(id)),
    ],
  };
  const ids = (["turn", "live", "todo", "held"] as const).filter(
    (id) => views[id].length > 0,
  );
  return [
    ...ids.map((id) => ({
      id,
      views: views[id],
      note: workSectionNote(ids, id, items, factory),
    })),
    ...(views.recent.length === 0
      ? []
      : [{ id: "recent" as const, views: views.recent, note: undefined }]),
  ];
}
