import { Link, linkOptions } from "@tanstack/react-router";
import { ArrowUpRightIcon } from "lucide-react";

import {
  FACT_CHIP,
  FactChip,
  FactChips,
  PRESSABLE_FACT_CHIP,
} from "@/client/components/fact-chip";
import { WrappedText } from "@/client/components/wrapped-text";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { isBeforeStart } from "@/client/features/work-items/lib/detail-attributes";
import { resultOrRunsTab } from "@/client/features/work-items/lib/result-or-runs-tab";
import { reviewNoteOf } from "@/client/features/work-items/lib/review-note";
import type { CurrentPullRequest } from "@/client/features/work-items/lib/run-summary";
import {
  productAttribute,
  type ProductOption,
} from "@/client/features/work-items/lib/work-item-product";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { cn } from "@/client/lib/utils";
import { formatDateTime } from "@/shared/date-format";
import { openPointsText } from "@/shared/open-points-text";
import { ATTRIBUTE_LABELS, KIND_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

/**
 * スマホの幅の詳細で、見出しの下に並べる札。種別、プロダクト、PR だけを出す。ほかの幅では何も出さない。
 *
 * 属性の一覧をそのまま置くと、最初の画面の半分が埋まり、本文が見えないためである。すべては、「i」から開く面にある(`DetailPhoneActions`)。
 * 今の判断に効くものは、あるときだけ足す: 待っている開始日時、着手を止めているタスク、見る理由のあるレビュー。
 * PR の本文に人が決める点があれば、札の下に文で添える。開いてマージする前に、目に入るようにするため。
 */
export function DetailChips({
  item,
  products,
  pullRequest,
  now,
}: {
  item: WorkItemDetail;
  products: readonly ProductOption[];
  /** タスクの今の PR。レビューと監査のタスクでは、代わりに、見る PR を出す。 */
  pullRequest: CurrentPullRequest | undefined;
  now: number;
}) {
  const onPhone = usePhoneWidth();
  if (!onPhone) return null;
  const product = productAttribute(item.productId, products);
  const shownPullRequest = item.pullRequest ?? pullRequest;
  const startAfter = isBeforeStart(item.status) ? item.startAfter : null;
  const blockedBy = item.siblingBlocks?.blockedBy ?? [];
  const reviewNote =
    item.review === null ? undefined : reviewNoteOf(item.review);
  const openPoints = openPointsText(item);
  return (
    <div className="mt-3.5">
      <FactChips label="種別、プロダクト、PR など">
        <FactChip>{KIND_LABELS[item.kind]}</FactChip>
        {product.kind === "product" && (
          <li>
            <Link
              to="/products/$id"
              params={{ id: product.product.id }}
              className={cn(FACT_CHIP, PRESSABLE_FACT_CHIP, "max-w-[60vw]")}
            >
              <span className="truncate">{product.product.name}</span>
            </Link>
          </li>
        )}
        {shownPullRequest != null && (
          <li>
            <a
              href={shownPullRequest.url}
              target="_blank"
              rel="noreferrer"
              className={cn(FACT_CHIP, PRESSABLE_FACT_CHIP)}
            >
              PR #{shownPullRequest.number}
              <ArrowUpRightIcon
                aria-hidden="true"
                className="size-3.5 text-muted-foreground"
              />
              <span className="sr-only">(新しいタブで開く)</span>
            </a>
          </li>
        )}
        {item.review !== null && reviewNote !== undefined && (
          <li>
            <Link
              {...(resultOrRunsTab(item.review.status) === "result"
                ? linkOptions({
                    to: "/items/$id/result",
                    params: { id: item.review.id },
                  })
                : linkOptions({
                    to: "/items/$id/runs",
                    params: { id: item.review.id },
                  }))}
              data-return-focus={`/items/${item.review.id}`}
              className={cn(FACT_CHIP, PRESSABLE_FACT_CHIP)}
            >
              {ATTRIBUTE_LABELS.review} {reviewNote}
            </Link>
          </li>
        )}
        {startAfter != null && (
          <FactChip>
            {formatDateTime(new Date(startAfter), new Date(now))} に開始
          </FactChip>
        )}
        {blockedBy.length > 0 && (
          <FactChip>
            {ATTRIBUTE_LABELS.blockedBy}{" "}
            {blockedBy.map(({ number }) => workItemRef(number)).join("、")}
          </FactChip>
        )}
      </FactChips>
      {openPoints !== undefined && (
        <p className="mt-2.5 text-sm text-pretty text-muted-foreground">
          <WrappedText text={`PR の${openPoints}`} />
        </p>
      )}
    </div>
  );
}
