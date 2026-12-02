import { Link } from "@tanstack/react-router";
import { Page } from "@/client/components/page";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/client/components/ui/breadcrumb";
import { MarkdownBody } from "@/client/features/work-items/components/markdown-body";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import {
  KIND_LABELS,
  STATUS_LABELS,
} from "@/client/features/work-items/hooks/work-item-labels";

const dateTimeFormat = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "long",
  timeStyle: "short",
});

function Meta({ item }: { item: WorkItemDetail }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2">
      <span>{KIND_LABELS[item.kind]}</span>
      <span aria-hidden="true">·</span>
      <span>{STATUS_LABELS[item.status]}</span>
      <span aria-hidden="true">·</span>
      <time dateTime={item.createdAt} className="tabular-nums">
        {dateTimeFormat.format(new Date(item.createdAt))}
      </time>
    </span>
  );
}

function ItemBreadcrumb({ title }: { title: string }) {
  return (
    <Breadcrumb aria-label="パンくず">
      {/* 長いタイトルは、折り返さずに1行へ切り詰める。 */}
      <BreadcrumbList className="flex-nowrap">
        <BreadcrumbItem className="shrink-0">
          <BreadcrumbLink asChild>
            <Link to="/">作業項目</Link>
          </BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator className="shrink-0" />
        <BreadcrumbItem className="min-w-0">
          <BreadcrumbPage className="truncate">{title}</BreadcrumbPage>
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
      breadcrumb={<ItemBreadcrumb title={item.title} />}
      title={item.title}
      description={<Meta item={item} />}
    >
      {/* 説明が画面の主な中身なので、「説明」の見出しは付けない。 */}
      {item.description === "" ? (
        <p className="mt-9 text-[15px] text-muted-foreground">
          説明はありません。
        </p>
      ) : (
        <div className="mt-9">
          <MarkdownBody source={item.description} />
        </div>
      )}
    </Page>
  );
}
