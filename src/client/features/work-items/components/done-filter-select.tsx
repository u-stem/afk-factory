import { useRouterState } from "@tanstack/react-router";
import { ListFilterIcon } from "lucide-react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import {
  DEFAULT_DONE_VIEW,
  DONE_VIEW_LABELS,
  DONE_VIEWS,
  type DoneView,
  parseDoneView,
} from "@/client/features/work-items/lib/work-item-views";

/**
 * 履歴に並べるタスクを選ぶ選択欄。枠を付けずに控えめに置く。
 *
 * 選んだ値は URL が持つ。読み終えるのを待たずに見た目を替えるため、履歴にいる間は、移り先を含む今の URL から読む。
 * ほかの画面へ移る間は、前の画面が出たままになるので、読んだ一覧の値(`shown`)を出し続ける。見た目が一瞬替わらないようにするため。
 */
export function DoneFilterSelect({
  shown,
  onChange,
}: {
  shown: DoneView;
  onChange: (next: DoneView) => void;
}) {
  const inUrl = useRouterState({
    select: ({ location }) =>
      location.pathname.endsWith("/history")
        ? (location.search.show ?? DEFAULT_DONE_VIEW)
        : undefined,
  });
  return (
    <Select
      value={inUrl ?? shown}
      onValueChange={(value) =>
        onChange(parseDoneView(value) ?? DEFAULT_DONE_VIEW)
      }
    >
      <SelectTrigger
        size="sm"
        aria-label="並べるタスク"
        className="border-0 bg-transparent px-2 text-[13px] text-muted-foreground shadow-none hover:bg-accent/60 hover:text-foreground dark:bg-transparent dark:hover:bg-accent/60"
      >
        <ListFilterIcon aria-hidden="true" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {DONE_VIEWS.map((view) => (
          <SelectItem key={view} value={view} className="text-[13px]">
            {DONE_VIEW_LABELS[view]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
