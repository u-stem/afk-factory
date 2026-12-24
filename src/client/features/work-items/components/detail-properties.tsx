import { Link } from "@tanstack/react-router";
import { AnimatePresence } from "motion/react";

import { ExternalLink } from "@/client/components/external-link";
import { BelowFieldReveal } from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { RepositoryLink } from "@/client/components/repository-link";
import type {
  Run,
  WorkItemDetail,
} from "@/client/features/work-items/api/work-items-api";
import {
  AuditProperty,
  CauseProperty,
  DefectsProperty,
  OriginItemProperty,
  ParentProperty,
  ReviewProperty,
} from "@/client/features/work-items/components/detail-linked-properties";
import {
  Property,
  RevealedProperty,
} from "@/client/features/work-items/components/detail-property-row";
import {
  KindLabel,
  StatusLabel,
} from "@/client/features/work-items/components/kind-status-label";
import { PatternProperty } from "@/client/features/work-items/components/pattern-property";
import { ProgressNote } from "@/client/features/work-items/components/progress-note";
import type { CurrentPullRequest } from "@/client/features/work-items/lib/run-summary";
import { showsUpdatedAt } from "@/client/features/work-items/lib/updated-at";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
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
import { postMergeValue } from "@/shared/post-merge-text";
import {
  autoReviewLine,
  RISK_LABEL,
  RISK_TIER_LABELS,
  riskReasonsText,
} from "@/shared/risk-tier-text";
import type { RunProgressNote } from "@/shared/run-labels";
import { issueReferenceParts, sourceLabel } from "@/shared/source-label";
import { ATTRIBUTE_LABELS, UNDECIDED_TEXT } from "@/shared/work-item-labels";

// 項目の今の PR の危険度。段階と、理由の鍵と文。
type CurrentRisk = NonNullable<Run["risk"]>;

// 項目の今の PR に、PR 後のレビューを自動で頼んだ理由。
type CurrentAutoReview = NonNullable<Run["autoReview"]>;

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
          className="min-w-0 rounded-sm font-medium text-pretty underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Phrases text={attribute.product.name} />
        </Link>
      )}
    </Property>
  );
}

// 項目に付いている開始日時。過ぎた後も、着手した後も、付いていれば出す。
// 編集で付けたり消したりすると、読み直しで出入りするので、行は高さごと動かす。
function StartAfterProperty({
  startAfter,
  written,
}: {
  startAfter: string | null | undefined;
  written: (date: Date) => string;
}) {
  return (
    <AnimatePresence initial={false}>
      {startAfter != null && (
        <RevealedProperty key="start-after" label={ATTRIBUTE_LABELS.startAfter}>
          <time dateTime={startAfter} className="tabular-nums">
            {written(new Date(startAfter))}
          </time>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 項目の今の PR。PR ができたときと、着手待ちに戻したときは、行が高さごと出入りする。
// 本文に、人が決める点があるときは、数を下に添える(`openPointsText`)。どのタブでも、PR を開いてマージする前に目に入る場所だからである。
function PullRequestProperty({
  pullRequest,
  openPoints,
}: {
  pullRequest: CurrentPullRequest | undefined;
  openPoints: string | undefined;
}) {
  return (
    <AnimatePresence initial={false}>
      {pullRequest !== undefined && (
        <RevealedProperty key="pr" label={ATTRIBUTE_LABELS.pullRequest} stacked>
          {/* 数が下に入っても、PR の番号がラベルと中央をそろえたままにするため、この行にも高さを持たせる。 */}
          <span className="flex min-h-7 items-center">
            <ExternalLink href={pullRequest.url}>
              <span className="tabular-nums">#{pullRequest.number}</span>
            </ExternalLink>
          </span>
          <BelowFieldReveal show={openPoints !== undefined}>
            <p className="pb-1 text-pretty">
              {openPoints !== undefined && <Phrases text={openPoints} />}
            </p>
          </BelowFieldReveal>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 項目の今の PR の「危険度」の行。決めた実行があるときだけ出す。PR の行と同じく、行が高さごと出入りする。
// 値は段階の語だけで、色は付けない。警告に見えるのは、低と中には、そぐわないため。
// 理由は、値の下に、短い名前を「、」でつないだ1行で、控えめな色で並べる。ツールチップに隠さず、読めるようにするため。理由がない(低)ときは、下の文を出さない。
// 決まりは、画面には書かない。決めるのはサーバーである。
// PR 後のレビューを自動で頼んだときは、理由の下に、そのことと理由を1行で添える。頼むのは危険度が高いか大きい変更なので、危険度と並べる。
function RiskProperty({
  risk,
  autoReview,
}: {
  risk: CurrentRisk | undefined;
  autoReview: CurrentAutoReview | undefined;
}) {
  return (
    <AnimatePresence initial={false}>
      {risk !== undefined && (
        <RevealedProperty key="risk" label={RISK_LABEL} stacked>
          {/* 理由が下に入っても、段階の語がラベルと中央をそろえたままにするため、この行にも高さを持たせる。 */}
          <span className="flex min-h-7 items-center">
            {RISK_TIER_LABELS[risk.tier]}
          </span>
          <BelowFieldReveal show={risk.reasons.length > 0}>
            <p className="pb-1 text-pretty text-muted-foreground">
              <Phrases text={riskReasonsText(risk)} />
            </p>
          </BelowFieldReveal>
          <BelowFieldReveal show={autoReview !== undefined}>
            <p className="pb-1 text-pretty text-muted-foreground">
              {autoReview !== undefined && (
                <Phrases text={autoReviewLine(autoReview)} />
              )}
            </p>
          </BelowFieldReveal>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// マージした PR の「マージ後」の行。マージのコミットの CI の様子を、短い文で出す(`postMergeValue`)。見せるものがない項目は、出さない。
// 完了にする操作は、行には置かない。ほかの状態と同じ、帯の操作が受け持つ(`itemActionsOf`)。
// 読み直しで出入りするので、行は高さごと動かす。
function PostMergeProperty({
  postMerge,
}: {
  postMerge: WorkItemDetail["postMerge"];
}) {
  return (
    <AnimatePresence initial={false}>
      {postMerge !== null && (
        <RevealedProperty key="post-merge" label={ATTRIBUTE_LABELS.postMerge}>
          <span className="text-pretty">
            <Phrases text={postMergeValue(postMerge)} />
          </span>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 元の Issue と元の PR が持つ、場所の3つの値。どちらも同じ形で、リンクの文字と先を決める。
type OriginReference = {
  readonly repository: string;
  readonly number: number;
  readonly url: string;
};

// 元の Issue か PR へのリンク。所有者を淡く、名前を強く、番号を添えて出す。リポジトリのリンクと同じ見た目と開き方にする。
// 幅が足りないときは、所有者と名前を省き、番号は削らない。番号が、リンクの先を見分ける唯一の手がかりなため。
// 文字の形は、`afkctl show` と同じ `issueReferenceParts` で決める。
function OriginLink({ origin }: { origin: OriginReference }) {
  const { owner, name, number } = issueReferenceParts(origin);
  return (
    <ExternalLink href={origin.url}>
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

// ラベルの列の幅は、広い幅(右の欄)では、全角5文字分(5em)に決める。値の左端と幅が、どの項目でも同じになる。
// 5文字より長いラベル(「見つかった不具合」)は、文節の切れ目(「見つかった」と「不具合」の間)で折り返す。
// 狭い幅(欄が上に積まれる)では、いちばん長いラベルに合わせ、折り返さない。値の左端が、どの行でもそろう。
// 行の高さは、間隔ではなく最小の高さで取る。値が折り返したときだけ、その行が伸びるようにするため。
export function DetailProperties({
  item,
  products,
  pullRequest,
  risk,
  autoReview,
  progress,
  now,
}: {
  item: WorkItemDetail;
  products: readonly ProductOption[];
  pullRequest: CurrentPullRequest | undefined;
  risk: CurrentRisk | undefined;
  autoReview: CurrentAutoReview | undefined;
  progress: RunProgressNote | undefined;
  now: number;
}) {
  // 登録日時と更新日時と開始日時の年は、今の時刻で決める。この3つは、時計を動かす理由にしない。年が替わる瞬間に開いたままでも、次に描き直したときに揃う。
  const written = (date: Date) => formatDateTime(date, new Date(now));
  const entry = sourceLabel(item.source);
  const origin = item.issue ?? item.pullRequest;
  return (
    // 行どうしの間隔は、各行の上の余白で取る(PropertyTerms)。最初の行の上の余白は、負の余白で打ち消す。
    <dl className="-mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 text-[13px] @3xl:grid-cols-[5em_minmax(0,1fr)]">
      <Property label="番号">
        <span className="tabular-nums">
          {formatWorkItemNumber(item.number)}
        </span>
      </Property>
      <Property label={ATTRIBUTE_LABELS.kind}>
        <KindLabel kind={item.kind} />
      </Property>
      <PatternProperty item={item} />
      <Property label={ATTRIBUTE_LABELS.status} stacked>
        {/* 2行目(進行中の段階と経った時間)が下に入っても、状態の文字がラベルと中央をそろえたままにするため、この行にも高さを持たせる。 */}
        <span className="flex min-h-7 items-center">
          <StatusLabel status={item.status} />
        </span>
        {/* 進行中は、一覧の行の2行目と同じ文を、状態の下に添える。詳細を開いたら、一覧の行より少ない情報しか見えない、ということがないようにするため。 */}
        {/* 進まない理由は、知らせの帯に出す。読み直しで出入りするので、高さごと動かす。下の余白(pb-1)も、高さが動く箱の中に持たせる。 */}
        <BelowFieldReveal show={progress !== undefined}>
          <p className="pb-1 text-pretty text-muted-foreground tabular-nums">
            {progress !== undefined && (
              <ProgressNote progress={progress} now={now} />
            )}
          </p>
        </BelowFieldReveal>
      </Property>
      <StartAfterProperty startAfter={item.startAfter} written={written} />
      <PullRequestProperty
        pullRequest={pullRequest}
        openPoints={openPointsText(item)}
      />
      <RiskProperty risk={risk} autoReview={autoReview} />
      <PostMergeProperty postMerge={item.postMerge} />
      <ReviewProperty review={item.review} />
      <AuditProperty audit={item.audit} />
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
            <RepositoryLink fullName={item.repository} />
          )}
        </Property>
      )}
      {/* 画面以外から作った項目だけに出す。画面から作った項目は、出さないのが普通なので、行を足さない。 */}
      {/* Issue か PR から足した項目は、入口の名前の下に、元の Issue か PR へのリンクを添える。 */}
      {entry !== null && (
        <Property label={ATTRIBUTE_LABELS.source} stacked={origin !== null}>
          {origin === null ? (
            entry
          ) : (
            <>
              {/* 2行目が下に入っても、入口の名前がラベルと中央をそろえたままにするため、この行にも高さを持たせる。 */}
              <span className="flex min-h-7 items-center">{entry}</span>
              <span className="flex min-h-7 items-center pb-1">
                <OriginLink origin={origin} />
              </span>
            </>
          )}
        </Property>
      )}
      <ParentProperty parent={item.parent} />
      <OriginItemProperty originItem={item.originItem} />
      <CauseProperty cause={item.cause} />
      <DefectsProperty defects={item.defects} />
      <Property label={ATTRIBUTE_LABELS.createdAt}>
        <time dateTime={item.createdAt} className="tabular-nums">
          {written(new Date(item.createdAt))}
        </time>
      </Property>
      {showsUpdatedAt(item.createdAt, item.updatedAt, written) && (
        <Property label={ATTRIBUTE_LABELS.updatedAt}>
          <time dateTime={item.updatedAt} className="tabular-nums">
            {written(new Date(item.updatedAt))}
          </time>
        </Property>
      )}
    </dl>
  );
}
