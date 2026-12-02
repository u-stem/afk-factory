import { Link } from "@tanstack/react-router";
import { Page } from "@/client/components/page";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
} from "@/client/components/ui/breadcrumb";
import {
  KindLabel,
  StatusLabel,
} from "@/client/features/work-items/components/kind-status-label";
import { MarkdownBody } from "@/client/features/work-items/components/markdown-body";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";

const dateTimeFormat = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "long",
  timeStyle: "short",
});

// ラベルの列の幅は、いちばん長いラベルに合わせる。値の左端が、どの行でもそろう。
// 行の高さは、間隔ではなく最小の高さで取る。値が折り返したときだけ、その行が伸びるようにするため。
function Properties({ item }: { item: WorkItemDetail }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-6 gap-y-1 text-[13px]">
      <dt className="text-muted-foreground">種別</dt>
      <dd className="flex min-h-7 items-center">
        <KindLabel kind={item.kind} />
      </dd>
      <dt className="text-muted-foreground">状態</dt>
      <dd className="flex min-h-7 items-center">
        <StatusLabel status={item.status} />
      </dd>
      <dt className="text-muted-foreground">登録日時</dt>
      <dd className="flex min-h-7 items-center">
        <time dateTime={item.createdAt} className="tabular-nums">
          {dateTimeFormat.format(new Date(item.createdAt))}
        </time>
      </dd>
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
