import { linkOptions } from "@tanstack/react-router";

import { PageTabs } from "@/client/components/page-tabs";
import type {
  WorkItemDetail,
  WorkItemKind,
} from "@/client/features/work-items/api/work-items-api";
import {
  type DetailTab,
  detailTabsOf,
} from "@/client/features/work-items/lib/investigation-result";
import { REVIEW_RESULT_LABEL } from "@/shared/review-report-text";

// タブの名前。結果のタブは、調査とレビューのタスクだけが持ち、説明のタブは、レビューと監査のタスクだけが持たない(`detailTabsOf`)。結果のタブの名前は、種別で変わる。
const TAB_LABELS = {
  description: "説明",
  result: "調査結果",
  runs: "状況",
  log: "作業ログ",
} as const satisfies Record<DetailTab, string>;

function tabLabel(tab: DetailTab, kind: WorkItemKind): string {
  return tab === "result" && kind === "review"
    ? REVIEW_RESULT_LABEL
    : TAB_LABELS[tab];
}

// タブの行き先。`linkOptions` は、行き先の型を保ったまま作るので、タブごとに書く。
function tabLink(tab: DetailTab, id: string) {
  switch (tab) {
    case "description":
      return linkOptions({ to: "/items/$id", params: { id } });
    case "result":
      return linkOptions({ to: "/items/$id/result", params: { id } });
    case "runs":
      return linkOptions({ to: "/items/$id/runs", params: { id } });
    case "log":
      return linkOptions({ to: "/items/$id/log", params: { id } });
  }
}

// 見出しの下のタブの並び。タスクの種別と追加元が、持つタブを決め、種別が、結果のタブの名前を決める。
export function DetailTabs({
  tab,
  item,
}: {
  /** 今描いているタブ。 */
  tab: DetailTab;
  item: Pick<WorkItemDetail, "id" | "kind" | "source">;
}) {
  const tabs = detailTabsOf(item);
  return (
    <PageTabs
      label="タスク"
      tabs={tabs.map((name) => ({
        label: tabLabel(name, item.kind),
        link: tabLink(name, item.id),
      }))}
      current={tabs.indexOf(tab)}
    />
  );
}
