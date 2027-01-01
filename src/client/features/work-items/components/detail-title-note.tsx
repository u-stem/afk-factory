import { Link, linkOptions } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";

import { QuietTooltip } from "@/client/components/quiet-tooltip";
import type {
  Run,
  WorkItemDetail,
} from "@/client/features/work-items/api/work-items-api";
import { ProgressNote } from "@/client/features/work-items/components/progress-note";
import { StatusBadge } from "@/client/features/work-items/components/status-badge";
import { detailSectionItemOf } from "@/client/features/work-items/lib/detail-section-item";
import { statusToneOf } from "@/client/features/work-items/lib/status-tone";
import type { RunProgressNote } from "@/shared/run-labels";
import { shownStatusOf } from "@/shared/shown-status";
import { ATTRIBUTE_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

// このタスクが出てきたタスク。サブタスクは親、レビューと監査は、PR を作ったタスク(元のタスク)。
// サブタスクはレビューにも監査にもならないので、両方を持つことはない。
// 親は、サブタスクが並ぶ状況のタブを開く。サブタスクから親へ移るのは、ほかのサブタスクを見に行くときだからである。元のタスクは、説明のタブを開く。
function originOf({
  parent,
  originItem,
}: Pick<WorkItemDetail, "parent" | "originItem">) {
  if (parent !== null) {
    return {
      ...parent,
      label: ATTRIBUTE_LABELS.parent,
      link: linkOptions({ to: "/items/$id/runs", params: { id: parent.id } }),
    };
  }
  return originItem === null
    ? null
    : {
        ...originItem,
        label: ATTRIBUTE_LABELS.originItem,
        link: linkOptions({ to: "/items/$id", params: { id: originItem.id } }),
      };
}

// このタスクの番号。出てきたタスクがあれば、その番号から「›」でたどる(パンくず)。
// 出てきたタスクのタイトルは、番号に乗せたときと、読み上げで伝える。並べると、このタスクのタイトルより先に、別のタイトルを読ませるため。
// 戻ったときは、出てきたタスクへのリンクがフォーカスを受ける(data-return-focus、use-focus-on-navigation.ts)。
function ItemPath({
  item,
}: {
  item: Pick<WorkItemDetail, "number" | "parent" | "originItem">;
}) {
  const origin = originOf(item);
  return (
    <span className="flex items-center gap-1.5 tabular-nums">
      {origin !== null && (
        <>
          <QuietTooltip
            // タイトルは200字まで書ける。画面の幅からはみ出さないよう、折り返す。
            content={
              <span className="block max-w-xs wrap-anywhere">
                {origin.title}
              </span>
            }
            enabled
            side="bottom"
          >
            <Link
              {...origin.link}
              data-return-focus={`/items/${origin.id}`}
              aria-label={`${origin.label} ${workItemRef(origin.number)} ${origin.title}`}
              className="rounded-sm underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {workItemRef(origin.number)}
            </Link>
          </QuietTooltip>
          <ChevronRightIcon aria-hidden="true" className="size-3" />
        </>
      )}
      <span className="font-medium text-foreground">
        {workItemRef(item.number)}
      </span>
    </span>
  );
}

/**
 * 詳細の見出しに添える1行。番号(サブタスク、レビュー、監査は、出てきたタスクの番号から)、状態のラベル、進み具合を、この順に並べる。
 *
 * 状態を見出しのそばに置くのは、最初に目に入るようにするためである。右の欄に置くと、ほかの属性に埋もれる。
 * その中では、このタスクの番号のすぐ右に置く。左端に置くと、隣が出てきたタスクの番号になり、そのタスクの状態に読めるため。
 * 進行中は、段階と時間を添える。詳細を開いたら、一覧より少ない情報しか見えない、ということがないようにするため。
 * 進まない理由は添えない。状況のタブの知らせの帯が、同じことを言うため。
 */
export function DetailTitleNote({
  item,
  run,
  progress,
  now,
}: {
  item: WorkItemDetail;
  /** 今の実行。 */
  run: Run | undefined;
  progress: RunProgressNote | undefined;
  now: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-note text-muted-foreground">
      <ItemPath item={item} />
      <StatusBadge
        status={shownStatusOf(item.status, run)}
        tone={statusToneOf(detailSectionItemOf(item), run)}
      />
      {progress !== undefined && (
        <span className="tabular-nums">
          <ProgressNote progress={progress} now={now} />
        </span>
      )}
    </div>
  );
}
