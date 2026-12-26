import { Link, linkOptions } from "@tanstack/react-router";
import { AnimatePresence, m } from "motion/react";

import { ExternalLink } from "@/client/components/external-link";
import { BelowFieldReveal } from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { RepositoryLink } from "@/client/components/repository-link";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import {
  Property,
  PropertyList,
  RevealedProperty,
} from "@/client/features/work-items/components/detail-property-row";
import { PatternProperty } from "@/client/features/work-items/components/pattern-property";
import {
  finishedAtLabelOf,
  isBeforeStart,
} from "@/client/features/work-items/lib/detail-attributes";
import { reviewLinkTab } from "@/client/features/work-items/lib/review-link-tab";
import { reviewNoteOf } from "@/client/features/work-items/lib/review-note";
import type { CurrentPullRequest } from "@/client/features/work-items/lib/run-summary";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
import {
  productAttribute,
  type ProductOption,
} from "@/client/features/work-items/lib/work-item-product";
import {
  locksPlacement,
  showsRepositoryField,
} from "@/client/features/work-items/lib/work-item-repository";
import { HEIGHT_REVEAL } from "@/client/lib/motion";
import { formatDateTime } from "@/shared/date-format";
import { openPointsText } from "@/shared/open-points-text";
import { issueReferenceParts } from "@/shared/source-label";
import {
  ATTRIBUTE_LABELS,
  KIND_LABELS,
  UNDECIDED_TEXT,
} from "@/shared/work-item-labels";
import { isFinished } from "@/shared/work-item-sections";

// アプリの中の行き先を指すリンクの見た目。属性の行のリンクは、どれも同じ見た目にする。
const INTERNAL_LINK =
  "min-w-0 rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

// 属するプロダクト。生きているプロダクトがなければ、行ごと出さない(productAttribute)。
// 名前は、そのプロダクトのページへのリンクにする。頭文字の印は置かない。すぐ隣の名前の最初の1字と同じことを言うため。
function ProductProperty({
  productId,
  products,
}: {
  productId: string | null;
  products: readonly ProductOption[];
}) {
  const attribute = productAttribute(productId, products);
  if (attribute.kind === "hidden") return null;
  return (
    <Property label={ATTRIBUTE_LABELS.product}>
      {attribute.kind === "unassigned" ? (
        <span className="text-muted-foreground">{UNDECIDED_TEXT}</span>
      ) : (
        <Link
          to="/products/$id"
          params={{ id: attribute.product.id }}
          className={`${INTERNAL_LINK} text-pretty`}
        >
          <Phrases text={attribute.product.name} />
        </Link>
      )}
    </Property>
  );
}

// 着手を待つ開始日時。着手したら出さない。始まった日時は、状況のタブの回にある。
// 編集で付けたり消したりすると、読み直しで出入りするので、行は高さごと動かす。
function StartAfterProperty({
  startAfter,
  written,
}: {
  startAfter: string | null;
  written: (date: Date) => string;
}) {
  return (
    <AnimatePresence initial={false}>
      {startAfter !== null && (
        <RevealedProperty key="start-after" label={ATTRIBUTE_LABELS.startAfter}>
          <time dateTime={startAfter} className="tabular-nums">
            {written(new Date(startAfter))}
          </time>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 項目の今の PR。
// 本文に、人が決める点があるときは、数を下に添える(`openPointsText`)。どのタブでも、PR を開いてマージする前に目に入る場所だからである。
function PullRequestProperty({
  pullRequest,
  openPoints,
}: {
  pullRequest: CurrentPullRequest;
  openPoints: string | undefined;
}) {
  return (
    <RevealedProperty label={ATTRIBUTE_LABELS.pullRequest} stacked>
      {/* 数が下に入っても、PR の番号がラベルと中央をそろえたままにするため、この行にも高さを持たせる。 */}
      <span className="flex min-h-7 items-center">
        <ExternalLink href={pullRequest.url} quietArrow>
          <span className="font-medium tabular-nums">
            #{pullRequest.number}
          </span>
        </ExternalLink>
      </span>
      <BelowFieldReveal show={openPoints !== undefined}>
        <p className="pb-1 text-pretty">
          {openPoints !== undefined && <Phrases text={openPoints} />}
        </p>
      </BelowFieldReveal>
    </RevealedProperty>
  );
}

// 項目の元になった Issue か、レビューする PR へのリンク。所有者を淡く、名前を強く、番号を添えて出す。リポジトリのリンクと同じ見た目と開き方にする。
// 幅が足りないときは、所有者と名前を省き、番号は削らない。番号が、リンクの先を見分ける唯一の手がかりなため。
// 文字の形は、`afkctl show` と同じ `issueReferenceParts` で決める。
function ReferenceLink({
  reference,
}: {
  reference: NonNullable<WorkItemDetail["issue" | "pullRequest"]>;
}) {
  const { owner, name, number } = issueReferenceParts(reference);
  return (
    <ExternalLink href={reference.url} quietArrow>
      <span className="flex min-w-0">
        <span className="min-w-0 truncate">
          <span className="text-muted-foreground">{owner}</span>
          <span className="font-medium">{name}</span>
        </span>
        <span className="shrink-0 tabular-nums">{number}</span>
      </span>
    </ExternalLink>
  );
}

// ファクトリーが作った PR の、レビューの項目へのリンク。番号の右には、見る理由があるときだけ文字を添える(`reviewNoteOf`)。
// 結果を読める状態(確認待ちと完了)では、結果のタブを開く。ほかは、説明のタブを開く。
// レビューから戻ったときは、このリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
function ReviewProperty({
  review,
}: {
  review: NonNullable<WorkItemDetail["review"]>;
}) {
  const note = reviewNoteOf(review);
  return (
    <RevealedProperty label={ATTRIBUTE_LABELS.review}>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <Link
          {...(reviewLinkTab(review.status) === "result"
            ? linkOptions({
                to: "/items/$id/result",
                params: { id: review.id },
              })
            : linkOptions({ to: "/items/$id", params: { id: review.id } }))}
          data-arrival-focus={`/items/${review.id}`}
          className={`${INTERNAL_LINK} tabular-nums`}
        >
          {formatWorkItemNumber(review.number)}
        </Link>
        {note !== undefined && (
          <span className="min-w-0 text-pretty text-muted-foreground">
            <Phrases text={note} />
          </span>
        )}
      </span>
    </RevealedProperty>
  );
}

// 次に開くもの(元の Issue、PR、レビュー)のまとまり。どれもなければ、まとまりごと出さない。
// PR ができたときと、着手待ちに戻したときは、読み直しで出入りする。上の間も一緒に、高さごと動かす。
function LinkProperties({
  item,
  pullRequest,
}: {
  item: WorkItemDetail;
  pullRequest: CurrentPullRequest | undefined;
}) {
  const shown =
    item.issue !== null ||
    item.pullRequest !== null ||
    pullRequest !== undefined ||
    item.review !== null;
  return (
    <AnimatePresence initial={false}>
      {shown && (
        <m.div
          className="overflow-clip [overflow-clip-margin:4px]"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={HEIGHT_REVEAL}
        >
          <PropertyList className="pt-4">
            {item.issue !== null && (
              <Property label={ATTRIBUTE_LABELS.issue}>
                <ReferenceLink reference={item.issue} />
              </Property>
            )}
            {/* レビューする PR。レビューの項目は自分の PR を作らないので、下の「PR」の行と並ぶことはない。 */}
            {item.pullRequest !== null && (
              <Property label={ATTRIBUTE_LABELS.pullRequest}>
                <ReferenceLink reference={item.pullRequest} />
              </Property>
            )}
            <AnimatePresence initial={false}>
              {pullRequest !== undefined && (
                <PullRequestProperty
                  key="pr"
                  pullRequest={pullRequest}
                  openPoints={openPointsText(item)}
                />
              )}
              {item.review !== null && (
                <ReviewProperty key="review" review={item.review} />
              )}
            </AnimatePresence>
          </PropertyList>
        </m.div>
      )}
    </AnimatePresence>
  );
}

/**
 * 詳細の右の欄に出す、項目の属性。
 *
 * 「この項目は何か」「次に開くもの」「いつのことか」の3つのまとまりを、間だけで分けて並べる。
 * 今の判断に使わないものは出さない。状態と番号は見出しの上(`DetailTitleNote`)、危険度は状況のタブの回、つながる項目は説明のタブの下にある。
 * 値は文字だけにし、左端をそろえる。種別にも、アイコンを付けない。項目が1つなので、見比べる手がかりは要らないため。
 */
export function DetailProperties({
  item,
  products,
  pullRequest,
  now,
}: {
  item: WorkItemDetail;
  products: readonly ProductOption[];
  pullRequest: CurrentPullRequest | undefined;
  now: number;
}) {
  // 日時の年は、今の時刻で決める。時計を動かす理由にはしない。年が替わる瞬間に開いたままでも、次に描き直したときに揃う。
  const written = (date: Date) => formatDateTime(date, new Date(now));
  const beforeStart = isBeforeStart(item.status);
  const finishedAt = isFinished(item.status) ? item.finishedAt : null;
  return (
    <div>
      {/* 行どうしの間隔は、各行の上の余白で取る(PropertyTerms)。最初の行の上の余白は、負の余白で打ち消す。 */}
      <PropertyList className="-mt-1">
        <Property label={ATTRIBUTE_LABELS.kind}>
          {KIND_LABELS[item.kind]}
        </Property>
        <ProductProperty productId={item.productId} products={products} />
        {/* リポジトリが1つのプロダクトでは、それに決まるので出さない。選んだリポジトリを外されて決まらない項目では出す。入力の欄と揃える。 */}
        {/* 進行中、一時停止、確認待ちの間と、続きのある中止の間は選び直せないので、そのためには出さない。 */}
        {showsRepositoryField(
          item.productId,
          products,
          item.repository === null &&
            !locksPlacement(item.status, item.canceledMidRun),
        ) && (
          <Property label={ATTRIBUTE_LABELS.repository}>
            {item.repository === null ? (
              <span className="text-muted-foreground">{UNDECIDED_TEXT}</span>
            ) : (
              <RepositoryLink fullName={item.repository} quietArrow />
            )}
          </Property>
        )}
        <PatternProperty item={item} beforeStart={beforeStart} />
        <StartAfterProperty
          startAfter={beforeStart ? (item.startAfter ?? null) : null}
          written={written}
        />
      </PropertyList>
      <LinkProperties item={item} pullRequest={pullRequest} />
      <PropertyList className="pt-4">
        <Property label={ATTRIBUTE_LABELS.createdAt}>
          <time dateTime={item.createdAt} className="tabular-nums">
            {written(new Date(item.createdAt))}
          </time>
        </Property>
        <AnimatePresence initial={false}>
          {finishedAt !== null && (
            <RevealedProperty
              key="finished-at"
              label={finishedAtLabelOf(item.status)}
            >
              <time dateTime={finishedAt} className="tabular-nums">
                {written(new Date(finishedAt))}
              </time>
            </RevealedProperty>
          )}
        </AnimatePresence>
      </PropertyList>
    </div>
  );
}
