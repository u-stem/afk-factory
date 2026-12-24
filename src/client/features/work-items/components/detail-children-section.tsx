import { Link } from "@tanstack/react-router";
import { useId } from "react";

import { Phrases } from "@/client/components/phrases";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { StatusIcon } from "@/client/features/work-items/components/kind-status-label";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
import {
  childDependsText,
  childrenCountText,
} from "@/shared/children-progress-text";
import { ATTRIBUTE_LABELS, STATUS_LABELS } from "@/shared/work-item-labels";

// ごみ箱のサブ項目に添える文字。ごみ箱のサブ項目は、詳細を開けないので、リンクにしない。
const TRASHED_TEXT = "ごみ箱";

// サブ項目の1行の中身。状態の印、題、番号、頼る前のサブ項目の順に並べる。状態の文字は、印の読み上げの名前にする。
function ChildRowContent({
  child,
  depends,
}: {
  child: WorkItemDetail["children"][number];
  depends: string | undefined;
}) {
  return (
    <>
      <span className="inline-flex h-5 shrink-0 items-center">
        <StatusIcon
          status={child.status}
          className="size-3.5 text-muted-foreground"
        />
        <span className="sr-only">{STATUS_LABELS[child.status]}</span>
      </span>
      <span className="min-w-0 flex-1 text-sm/5">
        <span className="wrap-anywhere">{child.title}</span>
        {(depends !== undefined || child.deleted) && (
          <span className="text-xs/5 text-muted-foreground">
            {" "}
            <Phrases
              text={[
                ...(child.deleted ? [TRASHED_TEXT] : []),
                ...(depends === undefined ? [] : [depends]),
              ].join(" · ")}
            />
          </span>
        )}
      </span>
      <span className="shrink-0 text-sm/5 text-muted-foreground tabular-nums">
        {formatWorkItemNumber(child.number)}
      </span>
    </>
  );
}

const ROW =
  "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none";

/**
 * サブ項目に分けた親の、説明のタブの「サブ項目」のまとまり。説明の下に置く。
 *
 * 見出しの横に、サブ項目の進み具合を「2 / 4 完了」の形で出す。ごみ箱のサブ項目は、分母に入れ、分子に入れない(`childrenProgress`)。
 * サブ項目の行は、順番の順に並べ、行ごとに、状態の印、題、番号を出す。前のサブ項目に頼るサブ項目は、「#21 の後」を淡く添える(`childDependsText`)。
 * 行の全体が、サブ項目の説明のタブへのリンクである。ごみ箱のサブ項目は、開けないので、リンクにせず、「ごみ箱」を添える。
 * サブ項目から戻ったときは、そのサブ項目の行がフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
 * 属性の欄には、サブ項目を並べない。8件まで並ぶと、欄が長くなりすぎるためである。
 *
 * @param props `items` はサブ項目。`progress` はサブ項目の進み具合。
 */
export function ChildrenSection({
  items,
  progress,
}: {
  items: WorkItemDetail["children"];
  progress: WorkItemDetail["childrenProgress"];
}) {
  const headingId = useId();
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="mt-9">
      <div className="flex items-baseline gap-2">
        <h2 id={headingId} className="text-sm font-medium">
          {ATTRIBUTE_LABELS.children}
        </h2>
        {progress !== null && (
          <span className="text-sm text-muted-foreground tabular-nums">
            {childrenCountText(progress)}
          </span>
        )}
      </div>
      <ol className="-mx-2 mt-2 flex flex-col">
        {items.map((child) => {
          const depends = childDependsText(child, items);
          return (
            <li key={child.id}>
              {child.deleted ? (
                <div className={ROW}>
                  <ChildRowContent child={child} depends={depends} />
                </div>
              ) : (
                <Link
                  to="/items/$id"
                  params={{ id: child.id }}
                  data-arrival-focus={`/items/${child.id}`}
                  className={`${ROW} transition-[background-color] hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent`}
                >
                  <ChildRowContent child={child} depends={depends} />
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
