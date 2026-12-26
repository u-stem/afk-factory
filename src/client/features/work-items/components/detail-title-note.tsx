import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";

import { QuietTooltip } from "@/client/components/quiet-tooltip";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { ProgressNote } from "@/client/features/work-items/components/progress-note";
import { StatusBadge } from "@/client/features/work-items/components/status-badge";
import { detailTabItemOf } from "@/client/features/work-items/lib/detail-tab-item";
import { statusToneOf } from "@/client/features/work-items/lib/status-tone";
import type { RunProgressNote } from "@/shared/run-labels";
import { ATTRIBUTE_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

const LINK =
  "rounded-sm underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

// この項目の番号。サブ項目は、親の番号から「›」でたどる(パンくず)。
// 親のタイトルは、番号に乗せたときと、読み上げで伝える。並べると、この項目のタイトルより先に、別のタイトルを読ませるため。
// 戻ったときは、親へのリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
function ItemPath({
  item,
}: {
  item: Pick<WorkItemDetail, "number" | "parent">;
}) {
  const { parent } = item;
  return (
    <span className="flex items-center gap-1.5 tabular-nums">
      {parent !== null && (
        <>
          <QuietTooltip
            // タイトルは200字まで書ける。画面の幅からはみ出さないよう、折り返す。
            content={
              <span className="block max-w-xs wrap-anywhere">
                {parent.title}
              </span>
            }
            enabled
            side="bottom"
          >
            <Link
              to="/items/$id"
              params={{ id: parent.id }}
              data-arrival-focus={`/items/${parent.id}`}
              aria-label={`${ATTRIBUTE_LABELS.parent} ${workItemRef(parent.number)} ${parent.title}`}
              className={LINK}
            >
              {workItemRef(parent.number)}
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

// レビューと監査の、PR を作った項目へのリンク。親ではないので、番号の並びには入れず、名前を付けて後ろに置く。
function OriginLink({ origin }: { origin: { id: string; number: number } }) {
  return (
    <span className="flex items-center gap-1.5">
      <span>{ATTRIBUTE_LABELS.originItem}</span>
      <Link
        to="/items/$id"
        params={{ id: origin.id }}
        data-arrival-focus={`/items/${origin.id}`}
        className={`${LINK} font-medium text-foreground tabular-nums`}
      >
        {workItemRef(origin.number)}
      </Link>
    </span>
  );
}

/**
 * 詳細の見出しに添える1行。番号(サブ項目は、親の番号から)、状態のラベル、進み具合、元の項目を、この順に並べる。
 *
 * 状態を見出しのそばに置くのは、最初に目に入るようにするためである。右の欄に置くと、ほかの属性に埋もれる。
 * その中では、この項目の番号のすぐ右に置く。左端に置くと、隣が親の番号になり、親の状態に読めるため。
 * 進行中は、一覧の行の2行目と同じ段階と時間を添える。詳細を開いたら、一覧より少ない情報しか見えない、ということがないようにするため。
 * 進まない理由は添えない。状況のタブの知らせの帯が、同じことを言うため。
 */
export function DetailTitleNote({
  item,
  progress,
  now,
}: {
  item: WorkItemDetail;
  progress: RunProgressNote | undefined;
  now: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13px] text-muted-foreground">
      <ItemPath item={item} />
      <StatusBadge
        status={item.status}
        tone={statusToneOf(detailTabItemOf(item))}
      />
      {progress !== undefined && (
        <span className="tabular-nums">
          <ProgressNote progress={progress} now={now} />
        </span>
      )}
      {item.originItem !== null && <OriginLink origin={item.originItem} />}
    </div>
  );
}
