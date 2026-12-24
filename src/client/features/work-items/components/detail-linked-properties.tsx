import { Link, linkOptions } from "@tanstack/react-router";
import { AnimatePresence } from "motion/react";

import { Phrases } from "@/client/components/phrases";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { RevealedProperty } from "@/client/features/work-items/components/detail-property-row";
import { isReportEntry } from "@/client/features/work-items/lib/investigation-result";
import { reviewLinkTab } from "@/client/features/work-items/lib/review-link-tab";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
import { cn } from "@/client/lib/utils";
import { reviewStateText } from "@/shared/review-link-text";
import { ATTRIBUTE_LABELS, STATUS_LABELS } from "@/shared/work-item-labels";

// 項目の行き先を指すリンクの見た目。属性の行のリンクは、どれも同じ見た目にする。
const ITEM_LINK =
  "min-w-0 rounded-sm font-medium tabular-nums underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

// 元の項目の「レビュー」の行。ファクトリーが作った PR を、ファクトリーがレビューしたときだけ出す。
// 番号がレビューの項目へのリンクで、右に、レビューの状態を1つの文字列で添える(`reviewStateText`)。指摘の中身は、エージェントが書いた文なので、出さない。
// 結果を読める状態(確認待ちと完了)では、結果のタブを開く。ほかは、説明のタブを開く。
// 読み直しでレビューができたときに、下の属性を飛ばさないよう、PR の行と同じく高さごと出入りする。
// レビューから戻ったときは、このリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
export function ReviewProperty({
  review,
}: {
  review: WorkItemDetail["review"];
}) {
  return (
    <AnimatePresence initial={false}>
      {review !== null && (
        <RevealedProperty key="review" label={ATTRIBUTE_LABELS.review}>
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <Link
              {...(reviewLinkTab(review.status) === "result"
                ? linkOptions({
                    to: "/items/$id/result",
                    params: { id: review.id },
                  })
                : linkOptions({ to: "/items/$id", params: { id: review.id } }))}
              data-arrival-focus={`/items/${review.id}`}
              className={ITEM_LINK}
            >
              {formatWorkItemNumber(review.number)}
            </Link>
            <span className="min-w-0 text-pretty text-muted-foreground">
              <Phrases text={reviewStateText(review)} />
            </span>
          </span>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 元の項目の「監査」の行。ファクトリーが作った PR の監査を、足したときだけ出す。足した理由(自動か、人が頼んだか)は出さない。
// 番号が監査の項目へのリンクで、右に、監査の状態を添える。説明の文と、ツールチップは付けない。
// 結果を読める状態(確認待ちと完了)では、結果のタブを開く。ほかは、説明のタブを開く。
// 「監査する」を選んだ後の読み直しで現れるので、レビューの行と同じく高さごと出入りする。
// 監査から戻ったときは、このリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
export function AuditProperty({ audit }: { audit: WorkItemDetail["audit"] }) {
  return (
    <AnimatePresence initial={false}>
      {audit !== null && (
        <RevealedProperty key="audit" label={ATTRIBUTE_LABELS.audit}>
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <Link
              {...(isReportEntry({
                kind: "investigation",
                status: audit.status,
              })
                ? linkOptions({
                    to: "/items/$id/result",
                    params: { id: audit.id },
                  })
                : linkOptions({ to: "/items/$id", params: { id: audit.id } }))}
              data-arrival-focus={`/items/${audit.id}`}
              className={ITEM_LINK}
            >
              {formatWorkItemNumber(audit.number)}
            </Link>
            <span className="min-w-0 text-pretty text-muted-foreground">
              {STATUS_LABELS[audit.status]}
            </span>
          </span>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// レビューの項目と監査の項目の「元の項目」の行。レビューの項目は、レビューする PR をファクトリーが作ったときだけ出す。監査の項目は、見直した PR を作った項目を削除していなければ出す。番号が、PR を作った項目へのリンクである。
// 元の項目から戻ったときは、このリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
export function OriginItemProperty({
  originItem,
}: {
  originItem: WorkItemDetail["originItem"];
}) {
  return (
    <AnimatePresence initial={false}>
      {originItem !== null && (
        <RevealedProperty key="origin-item" label={ATTRIBUTE_LABELS.originItem}>
          <Link
            to="/items/$id"
            params={{ id: originItem.id }}
            data-arrival-focus={`/items/${originItem.id}`}
            className={ITEM_LINK}
          >
            {formatWorkItemNumber(originItem.number)}
          </Link>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 原因の項目と、見つかった不具合の、相手へのリンク。番号とタイトルがリンクで、状態を下の行に淡く添える。
// タイトルは2行までで切る。ツールチップは付けない。全体は、リンク先の項目で読める。
// タイトルは、あえて `Phrases` に通さない。値の列は、番号を除くと全角8文字ほどしかない。
// 文節の切れ目でだけ折ると、1行目が短くなり、2行までに読めるタイトルが減る。
// 行き先は説明のタブである。戻ったときは、このリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
function LinkedItem({ link }: { link: NonNullable<WorkItemDetail["cause"]> }) {
  return (
    <span className="flex min-w-0 flex-col pb-1">
      <Link
        to="/items/$id"
        params={{ id: link.id }}
        data-arrival-focus={`/items/${link.id}`}
        className={cn(ITEM_LINK, "flex items-baseline gap-2 py-1 font-normal")}
      >
        <span className="shrink-0 font-medium">
          {formatWorkItemNumber(link.number)}
        </span>
        <span className="line-clamp-2 min-w-0 break-words">{link.title}</span>
      </Link>
      <span className="text-muted-foreground">
        {STATUS_LABELS[link.status]}
      </span>
    </span>
  );
}

// 不具合の項目の「原因の項目」の行。原因の項目を結んでいるときだけ出す。読み直しで現れるので、レビューの行と同じく高さごと出入りする。
export function CauseProperty({ cause }: { cause: WorkItemDetail["cause"] }) {
  return (
    <AnimatePresence initial={false}>
      {cause !== null && (
        <RevealedProperty key="cause" label={ATTRIBUTE_LABELS.cause} stacked>
          <LinkedItem link={cause} />
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 原因の項目の「見つかった不具合」の行。結んだ不具合の項目が1件でもあるときだけ出す。古い順に、縦に並べる。
export function DefectsProperty({
  defects,
}: {
  defects: WorkItemDetail["defects"];
}) {
  return (
    <AnimatePresence initial={false}>
      {defects.length > 0 && (
        <RevealedProperty
          key="defects"
          label={ATTRIBUTE_LABELS.defects}
          stacked
        >
          <ul className="flex min-w-0 flex-col">
            {defects.map((defect) => (
              <li key={defect.id} className="min-w-0">
                <LinkedItem link={defect} />
              </li>
            ))}
          </ul>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 設計で分けたサブ項目の「親」の行。分けたサブ項目のときだけ出す。番号が、親の項目の説明のタブへのリンクで、右に、親の状態を淡い色で添える。
// 形は、「監査」の行と同じである。親のタイトルは、出さない(「元の項目」の行と同じく、番号でたどる)。
// 親から戻ったときは、このリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
export function ParentProperty({
  parent,
}: {
  parent: WorkItemDetail["parent"];
}) {
  return (
    <AnimatePresence initial={false}>
      {parent !== null && (
        <RevealedProperty key="parent" label={ATTRIBUTE_LABELS.parent}>
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <Link
              to="/items/$id"
              params={{ id: parent.id }}
              data-arrival-focus={`/items/${parent.id}`}
              className={ITEM_LINK}
            >
              {formatWorkItemNumber(parent.number)}
            </Link>
            <span className="min-w-0 text-pretty text-muted-foreground">
              {STATUS_LABELS[parent.status]}
            </span>
          </span>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}
