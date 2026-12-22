// ⌘K の作業項目の検索を、パレットに渡す形にする。パレットは機能を import できないので、ここで組み立てる。
import type { PaletteWorkItemSearch } from "@/client/components/palette-work-items";
import {
  fetchFinishedWorkItems,
  fetchWorkItems,
  type WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import { StatusIcon } from "@/client/features/work-items/components/kind-status-label";
import { rowTarget } from "@/client/features/work-items/lib/row-target";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
import { createWorkItemSearch } from "@/client/features/work-items/lib/work-item-search";
import { STATUS_LABELS } from "@/shared/work-item-labels";

// 終わった項目は、プロダクトで絞らず、レビューと監査も含めて探す。
const findWorkItems = createWorkItemSearch<WorkItemSummary>({
  unfinished: async (signal) => (await fetchWorkItems(signal)).items,
  finished: async (query, signal) =>
    (await fetchFinishedWorkItems({ ...query, productId: undefined }, signal))
      .items,
});

function toPaletteWorkItem(item: WorkItemSummary) {
  return {
    id: item.id,
    title: item.title,
    number: formatWorkItemNumber(item.number),
    icon: (
      <>
        <StatusIcon status={item.status} className="text-muted-foreground" />
        <span className="sr-only">{STATUS_LABELS[item.status]}</span>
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
