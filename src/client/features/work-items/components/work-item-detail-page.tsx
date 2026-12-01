import { useId } from "react";
import { Page } from "@/client/components/page";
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
 * 説明と受け入れ条件は、React のテキストとしてだけ出す。エージェントにとって信頼しないデータであり、HTML として解釈しない。
 *
 * @param item 表示する作業項目。
 */
export function WorkItemDetailPage({ item }: { item: WorkItemDetail }) {
  const descriptionId = useId();
  const criteriaId = useId();

  return (
    <Page title={item.title} description={<Meta item={item} />}>
      {item.description !== "" && (
        <section aria-labelledby={descriptionId} className="mt-9">
          <h2
            id={descriptionId}
            className="mb-2 text-[13px] font-semibold text-muted-foreground"
          >
            説明
          </h2>
          {/* 改行だけを保つ。 */}
          <p className="text-[15px]/relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
            {item.description}
          </p>
        </section>
      )}
      {item.acceptanceCriteria.length > 0 && (
        <section aria-labelledby={criteriaId} className="mt-9">
          <h2
            id={criteriaId}
            className="mb-2 text-[13px] font-semibold text-muted-foreground"
          >
            受け入れ条件
          </h2>
          <ol className="grid list-decimal gap-1.5 pl-6 text-[15px]/relaxed marker:text-muted-foreground marker:tabular-nums">
            {item.acceptanceCriteria.map((criterion) => (
              <li key={criterion.id} className="pl-1 [overflow-wrap:anywhere]">
                {criterion.text}
              </li>
            ))}
          </ol>
        </section>
      )}
    </Page>
  );
}
