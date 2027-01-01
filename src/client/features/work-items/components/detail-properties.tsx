import { Link, linkOptions } from "@tanstack/react-router";
import { AnimatePresence } from "motion/react";

import { ExternalLink } from "@/client/components/external-link";
import { BelowFieldReveal } from "@/client/components/form-feedback";
import {
  Property,
  PropertyList,
  RevealedProperty,
} from "@/client/components/property-list";
import { QuietTooltip } from "@/client/components/quiet-tooltip";
import { RepositoryLink } from "@/client/components/repository-link";
import { WrappedText } from "@/client/components/wrapped-text";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { StatusIcon } from "@/client/features/work-items/components/kind-status-label";
import { PatternProperty } from "@/client/features/work-items/components/pattern-property";
import {
  finishedAtLabelOf,
  isBeforeStart,
} from "@/client/features/work-items/lib/detail-attributes";
import { resultOrRunsTab } from "@/client/features/work-items/lib/result-or-runs-tab";
import { reviewNoteOf } from "@/client/features/work-items/lib/review-note";
import type { CurrentPullRequest } from "@/client/features/work-items/lib/run-summary";
import {
  productAttribute,
  type ProductOption,
} from "@/client/features/work-items/lib/work-item-product";
import {
  locksPlacement,
  showsRepositoryField,
} from "@/client/features/work-items/lib/work-item-repository";
import { formatDateTime } from "@/shared/date-format";
import { openPointsText } from "@/shared/open-points-text";
import { issueReferenceParts } from "@/shared/source-label";
import {
  ATTRIBUTE_LABELS,
  DOCKER_ATTRIBUTE_TEXT,
  KIND_LABELS,
  STATUS_LABELS,
  UNDECIDED_TEXT,
} from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";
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
          <WrappedText text={attribute.product.name} />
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

type SiblingLink = Omit<
  NonNullable<WorkItemDetail["siblingBlocks"]>["blockedBy"][number],
  "deleted" | "merged"
> & { readonly deleted?: boolean };

// 今このサブタスクを止めているタスクか、このサブタスクが止めているタスク。1行に1件ずつ、状態の印と番号を並べる。
// 止めているタスクのうち、もうマージされたものは、印が完了かマージ後の CI 待ちになるので、どれを待っているかを見分けられる。
// タイトルは、番号に乗せたときと、読み上げで伝える。見出しの上の、親の番号と同じにするため。
// ごみ箱のタスクは、詳細を開けないので、リンクにしない。
// 戻ったときは、そのリンクがフォーカスを受ける(data-return-focus、use-focus-on-navigation.ts)。
function SiblingsProperty({
  label,
  items,
}: {
  label: string;
  items: readonly SiblingLink[];
}) {
  return (
    <RevealedProperty label={label} stacked>
      {items.map(({ id, number, title, status, deleted }) => (
        <span
          key={id}
          className="flex min-h-7 items-center gap-1.5 tabular-nums in-data-sheet:min-h-11"
        >
          <StatusIcon
            status={status}
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <span className="sr-only">{STATUS_LABELS[status]}</span>
          {deleted === true ? (
            <span className="text-muted-foreground">
              {workItemRef(number)} ごみ箱
            </span>
          ) : (
            <QuietTooltip
              // タイトルは200字まで書ける。画面の幅からはみ出さないよう、折り返す。
              content={
                <span className="block max-w-xs wrap-anywhere">{title}</span>
              }
              enabled
              side="bottom"
            >
              <Link
                to="/items/$id"
                params={{ id }}
                data-return-focus={`/items/${id}`}
                aria-label={`${workItemRef(number)} ${title}`}
                className={INTERNAL_LINK}
              >
                {workItemRef(number)}
              </Link>
            </QuietTooltip>
          )}
        </span>
      ))}
    </RevealedProperty>
  );
}

// 分けたサブタスクを、今止めているタスクと、このサブタスクが止めているタスクの行。それぞれ、なければ出さない。
// マージが進むと読み直しで消えるので、行は高さごと動かす。
function BlockProperties({
  siblingBlocks,
}: Pick<WorkItemDetail, "siblingBlocks">) {
  const blockedBy = siblingBlocks?.blockedBy ?? [];
  const blocking = siblingBlocks?.blocking ?? [];
  return (
    <AnimatePresence initial={false}>
      {blockedBy.length > 0 && (
        <SiblingsProperty
          key="blocked-by"
          label={ATTRIBUTE_LABELS.blockedBy}
          items={blockedBy}
        />
      )}
      {blocking.length > 0 && (
        <SiblingsProperty
          key="blocking"
          label={ATTRIBUTE_LABELS.blocking}
          items={blocking}
        />
      )}
    </AnimatePresence>
  );
}

// PR へのリンク。どの種別のタスクでも、番号だけを出す。リポジトリは、見出しか「リポジトリ」の行で分かるため。
function PullRequestLink({ number, url }: CurrentPullRequest) {
  return (
    <ExternalLink href={url} quietArrow>
      <span className="font-medium tabular-nums">#{number}</span>
    </ExternalLink>
  );
}

// タスクの今の PR。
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
      <span className="flex min-h-7 items-center in-data-sheet:min-h-12">
        <PullRequestLink {...pullRequest} />
      </span>
      <BelowFieldReveal show={openPoints !== undefined}>
        <p className="pb-1 text-pretty in-data-sheet:-mt-1.5 in-data-sheet:pb-3 in-data-sheet:text-sm in-data-sheet:text-muted-foreground">
          {openPoints !== undefined && <WrappedText text={openPoints} />}
        </p>
      </BelowFieldReveal>
    </RevealedProperty>
  );
}

// タスクの元になった Issue へのリンク。所有者を淡く、名前を強く、番号を添えて出す。リポジトリのリンクと同じ見た目と開き方にする。
// 幅が足りないときは、所有者と名前を省き、番号は削らない。番号が、リンクの先を見分ける唯一の手がかりなため。
// 文字の形は、`afktory show` と同じ `issueReferenceParts` で決める。
function IssueLink({ issue }: { issue: NonNullable<WorkItemDetail["issue"]> }) {
  const { owner, name, number } = issueReferenceParts(issue);
  return (
    <ExternalLink href={issue.url} quietArrow>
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

// ファクトリーが作った PR の、レビューのタスクへのリンク。番号の右には、見る理由があるときだけ文字を添える(`reviewNoteOf`)。
// 結果を読める状態(確認待ちと完了)では、結果のタブを開く。ほかは、状況のタブを開く。
// レビューから戻ったときは、このリンクがフォーカスを受ける(data-return-focus、use-focus-on-navigation.ts)。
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
          {...(resultOrRunsTab(review.status) === "result"
            ? linkOptions({
                to: "/items/$id/result",
                params: { id: review.id },
              })
            : linkOptions({
                to: "/items/$id/runs",
                params: { id: review.id },
              }))}
          data-return-focus={`/items/${review.id}`}
          className={`${INTERNAL_LINK} tabular-nums`}
        >
          {workItemRef(review.number)}
        </Link>
        {note !== undefined && (
          <span className="min-w-0 text-pretty text-muted-foreground">
            <WrappedText text={note} />
          </span>
        )}
      </span>
    </RevealedProperty>
  );
}

// 次に開くもの(元の Issue、PR、レビュー)の行。
// PR とレビューの行は、読み直しで出入りするので、高さごと動かす。
function LinkProperties({
  item,
  pullRequest,
}: {
  item: WorkItemDetail;
  pullRequest: CurrentPullRequest | undefined;
}) {
  return (
    <>
      {item.issue !== null && (
        <Property label={ATTRIBUTE_LABELS.issue}>
          <IssueLink issue={item.issue} />
        </Property>
      )}
      {/* レビューか監査が見る PR。どちらのタスクも自分の PR を作らないので、下の「PR」の行と並ぶことはない。 */}
      {item.pullRequest !== null && (
        <Property label={ATTRIBUTE_LABELS.pullRequest}>
          <PullRequestLink {...item.pullRequest} />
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
    </>
  );
}

/**
 * 詳細の右の欄に出す、タスクの属性。
 *
 * 「このタスクは何か」「今止まっている理由と、止めている相手」「次に開くもの」「いつのことか」の順に、同じ間で並べる。行が少ないので、まとまりには分けない。1行だけのまとまりが、浮いて見えるため。
 * 今の判断に使わないものは出さない。状態と番号は見出しの上(`DetailTitleNote`)、注意が必要な変更は状況のタブの回、原因のタスクと見つかった不具合は説明のタブの下、サブタスクは状況のタブにある。
 * 値は文字だけにし、左端をそろえる。種別にも、アイコンを付けない。タスクが1つなので、見比べる手がかりは要らないため。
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
    <PropertyList>
      <Property label={ATTRIBUTE_LABELS.kind}>
        {KIND_LABELS[item.kind]}
      </Property>
      <ProductProperty productId={item.productId} products={products} />
      {/* リポジトリが1つのプロダクトでは、それに決まるので出さない。選んだリポジトリを外されて決まらないタスクでは出す。入力の欄と揃える。 */}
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
      {item.docker && (
        <Property label={ATTRIBUTE_LABELS.docker}>
          {DOCKER_ATTRIBUTE_TEXT}
        </Property>
      )}
      <StartAfterProperty
        startAfter={beforeStart ? (item.startAfter ?? null) : null}
        written={written}
      />
      <BlockProperties siblingBlocks={item.siblingBlocks} />
      <LinkProperties item={item} pullRequest={pullRequest} />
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
  );
}
