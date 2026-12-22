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
 * 終了のタブに並べる項目を選ぶ選択欄。タブの行の右端に、枠を付けずに控えめに置く。
 *
 * 選んだ値は URL が持つ。読み終えるのを待たずに見た目を替えるため、終了のタブにいる間は、移り先を含む今の URL から読む。
 * ほかのタブへ移る間は、前の画面が出たままになるので、読んだ一覧の値(`shown`)を出し続ける。見た目が一瞬替わらないようにするため。
 * タブの本文が描くので、終了のタブにいるときだけ出る。タブの行(`PageTabs` の高さ `h-10` と下線)の分だけ、上へ出して重ねる。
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
      location.pathname.endsWith("/done")
        ? (location.search.show ?? DEFAULT_DONE_VIEW)
        : undefined,
  });
  return (
    <div className="absolute -top-[41px] right-0 z-10 flex h-10 items-center">
      <Select
        value={inUrl ?? shown}
        onValueChange={(value) =>
          onChange(parseDoneView(value) ?? DEFAULT_DONE_VIEW)
        }
      >
        <SelectTrigger
          size="sm"
          aria-label="並べる項目"
          className="border-0 bg-transparent px-2 text-[13px] text-muted-foreground shadow-none hover:bg-accent/60 hover:text-foreground dark:bg-transparent dark:hover:bg-accent/60"
        >
          {/* 狭い幅では、4つのタブと並ぶので、アイコンだけにする。名前と値は、読み上げに残る。 */}
          <ListFilterIcon aria-hidden="true" />
          <span className="max-sm:sr-only">
            <SelectValue />
          </span>
        </SelectTrigger>
        <SelectContent align="end">
          {DONE_VIEWS.map((view) => (
            <SelectItem key={view} value={view} className="text-[13px]">
              {DONE_VIEW_LABELS[view]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
