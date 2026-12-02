import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";
import { Page } from "@/client/components/page";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
} from "@/client/components/ui/breadcrumb";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { KindSelect } from "@/client/features/work-items/components/kind-select";
import { StatusLabel } from "@/client/features/work-items/components/kind-status-label";
import { MarkdownBody } from "@/client/features/work-items/components/markdown-body";
import { showsUpdatedAt } from "@/client/features/work-items/lib/updated-at";

const dateTimeFormat = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "long",
  timeStyle: "short",
});

// ラベルと値は、どちらも同じ最小の高さで中央に置く。値が折り返したとき、ラベルは 1 行目にそろう。
function Property({
  label,
  labelId,
  children,
}: {
  label: string;
  labelId?: string;
  children: ReactNode;
}) {
  return (
    <>
      <dt
        id={labelId}
        className="flex min-h-7 items-center text-muted-foreground"
      >
        {label}
      </dt>
      <dd className="flex min-h-7 items-center">{children}</dd>
    </>
  );
}

const formatDateTime = (date: Date) => dateTimeFormat.format(date);

// ラベルの列の幅は、いちばん長いラベルに合わせる。値の左端が、どの行でもそろう。
// 行の高さは、間隔ではなく最小の高さで取る。値が折り返したときだけ、その行が伸びるようにするため。
function Properties({ item }: { item: WorkItemDetail }) {
  const kindLabelId = useId();
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-6 gap-y-1 text-[13px]">
      <Property label="種別" labelId={kindLabelId}>
        {/* 項目ごとに作り直す。選んだ値を、別の項目へ持ち越さないため。 */}
        <KindSelect key={item.id} item={item} labelledBy={kindLabelId} />
      </Property>
      <Property label="状態">
        <StatusLabel status={item.status} />
      </Property>
      <Property label="登録日時">
        <time dateTime={item.createdAt} className="tabular-nums">
          {formatDateTime(new Date(item.createdAt))}
        </time>
      </Property>
      {showsUpdatedAt(item.createdAt, item.updatedAt, formatDateTime) && (
        <Property label="更新日時">
          <time dateTime={item.updatedAt} className="tabular-nums">
            {formatDateTime(new Date(item.updatedAt))}
          </time>
        </Property>
      )}
    </dl>
  );
}

// 今の画面(タイトル)は含めず、親の階層で終える。タイトルは見出しが示すので、繰り返さない。
function ItemBreadcrumb() {
  return (
    <Breadcrumb aria-label="パンくず">
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbLink asChild>
            <Link to="/">作業項目</Link>
          </BreadcrumbLink>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}

/**
 * 作業項目の詳細の画面(`/items/$id`)。
 *
 * 説明は Markdown として出す。生の HTML は解釈せず、リンクと画像を絞る(`MarkdownBody`)。
 */
export function WorkItemDetailPage({ item }: { item: WorkItemDetail }) {
  return (
    <Page
      breadcrumb={<ItemBreadcrumb />}
      title={item.title}
      aside={<Properties item={item} />}
    >
      {/* 説明が画面の主な中身なので、「説明」の見出しは付けない。 */}
      {item.description === "" ? (
        <p className="text-[15px] text-muted-foreground">説明はありません。</p>
      ) : (
        <MarkdownBody source={item.description} />
      )}
    </Page>
  );
}
