import { Link } from "@tanstack/react-router";

import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { ProgressNote } from "@/client/features/work-items/components/progress-note";
import { StatusBadge } from "@/client/features/work-items/components/status-badge";
import { detailTabItemOf } from "@/client/features/work-items/lib/detail-tab-item";
import { statusToneOf } from "@/client/features/work-items/lib/status-tone";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
import type { RunProgressNote } from "@/shared/run-labels";
import { ATTRIBUTE_LABELS } from "@/shared/work-item-labels";

// この項目が属する項目。サブ項目の親か、レビューと監査の、PR を作った項目。
// サブ項目はレビューにも監査にもならないので、両方を持つことはない。
type Origin = {
  readonly id: string;
  readonly number: number;
  readonly label: string;
  // 元の項目のタイトルは、API が返さない。レビューと監査の題が、PR を言うので、番号で足りる。
  readonly title?: string;
};

function originOf(
  item: Pick<WorkItemDetail, "parent" | "originItem">,
): Origin | undefined {
  if (item.parent !== null) {
    const { id, number, title } = item.parent;
    return { id, number, title, label: ATTRIBUTE_LABELS.parent };
  }
  return item.originItem === null
    ? undefined
    : { ...item.originItem, label: ATTRIBUTE_LABELS.originItem };
}

// 親か元の項目へのリンク。残りの幅に収め、長いタイトルは1行で切る。収まる幅がなければ、次の行に回る。
// 戻ったときは、このリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
function OriginLink({ origin }: { origin: Origin }) {
  return (
    <span className="flex min-w-0 flex-[1_1_12rem] items-center gap-1.5">
      <span className="shrink-0">{origin.label}</span>
      <Link
        to="/items/$id"
        params={{ id: origin.id }}
        data-arrival-focus={`/items/${origin.id}`}
        className="flex min-w-0 gap-1.5 rounded-sm underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="shrink-0 font-medium text-foreground tabular-nums">
          {formatWorkItemNumber(origin.number)}
        </span>
        {origin.title !== undefined && (
          <span className="truncate">{origin.title}</span>
        )}
      </Link>
    </span>
  );
}

/**
 * 詳細の見出しに添える1行。状態のラベル、番号、進み具合、親か元の項目を、この順に並べる。
 *
 * 状態は、最初に目に入る見出しのそばに置く。右の欄に置くと、ほかの属性に埋もれるため。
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
  const origin = originOf(item);
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13px] text-muted-foreground">
      <StatusBadge
        status={item.status}
        tone={statusToneOf(detailTabItemOf(item))}
      />
      <span className="tabular-nums">{formatWorkItemNumber(item.number)}</span>
      {progress !== undefined && (
        <span className="tabular-nums">
          <ProgressNote progress={progress} now={now} />
        </span>
      )}
      {origin !== undefined && <OriginLink origin={origin} />}
    </div>
  );
}
