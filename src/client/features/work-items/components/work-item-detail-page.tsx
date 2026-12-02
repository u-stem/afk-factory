import { Page } from "@/client/components/page";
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

/**
 * 作業項目の詳細の画面(`/items/$id`)。
 *
 * 説明は Markdown として出す。生の HTML は解釈せず、リンクと画像を絞る(`MarkdownBody`)。
 */
export function WorkItemDetailPage({ item }: { item: WorkItemDetail }) {
  return (
    <Page title={item.title} description={<Meta item={item} />}>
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
