// ⌘K のドキュメントとタスクの検索を、パレットに渡す形にする。パレットは機能を import できないので、ここで組み立てる。
import type { PaletteDocSearch } from "@/client/components/palette-docs";
import type { PaletteWorkItemSearch } from "@/client/components/palette-work-items";
import { DOC_CHAPTERS } from "@/client/features/docs/lib/doc-pages";
import { searchDocPages } from "@/client/features/docs/lib/doc-search";
import {
  fetchFinishedWorkItems,
  fetchWorkItems,
  type WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import { StatusIcon } from "@/client/features/work-items/components/kind-status-label";
import { rowTarget } from "@/client/features/work-items/lib/row-target";
import { createWorkItemSearch } from "@/client/features/work-items/lib/work-item-search";
import { shownStatusOf } from "@/shared/shown-status";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

const DOC_PAGES = DOC_CHAPTERS.flatMap((chapter) => chapter.pages);

/** `CommandPalette` の `searchDocs` に渡す関数。 */
export const searchPaletteDocs: PaletteDocSearch = (query) =>
  searchDocPages(DOC_PAGES, query);

// 終わったタスクは、プロダクトで絞らず、レビューと監査も含めて探す。
const findWorkItems = createWorkItemSearch<WorkItemSummary>({
  unfinished: async (signal) => (await fetchWorkItems(signal)).items,
  finished: async (query, signal) =>
    (await fetchFinishedWorkItems({ ...query, productId: undefined }, signal))
      .items,
});

function toPaletteWorkItem(item: WorkItemSummary) {
  const status = shownStatusOf(item.status, item.run);
  return {
    id: item.id,
    title: item.title,
    number: workItemRef(item.number),
    icon: (
      <>
        <StatusIcon status={status} className="text-muted-foreground" />
        <span className="sr-only">{STATUS_LABELS[status]}</span>
      </>
    ),
    target: rowTarget(item),
  };
}

/** `CommandPalette` の `searchWorkItems` に渡す関数。 */
export const searchPaletteWorkItems: PaletteWorkItemSearch = async (
  query,
  signal,
) => {
  const match = await findWorkItems(query, signal);
  return (current) => match(current).map(toPaletteWorkItem);
};
