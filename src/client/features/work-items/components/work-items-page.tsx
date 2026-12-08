import { Link, type LinkOptions, linkOptions } from "@tanstack/react-router";
import { SlidersHorizontalIcon } from "lucide-react";
import {
  AnimatePresence,
  m,
  type Transition,
  useDragControls,
} from "motion/react";
import { Reorder } from "motion/react-m";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { ExternalLink } from "@/client/components/external-link";
import { BelowFieldReveal } from "@/client/components/form-feedback";
import { Page } from "@/client/components/page";
import type { PageCommandGroup } from "@/client/components/page-commands";
import { PageTabs } from "@/client/components/page-tabs";
import { Phrases } from "@/client/components/phrases";
import { RowHighlight } from "@/client/components/row-highlight";
import { Button } from "@/client/components/ui/button";
import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import { AddWorkItemButton } from "@/client/features/work-items/components/add-work-item-button";
import {
  KindLabel,
  SectionLabel,
  StatusLabel,
} from "@/client/features/work-items/components/kind-status-label";
import { ProgressNote } from "@/client/features/work-items/components/progress-note";
import {
  useWorkItemOrder,
  type WorkItemOrder,
} from "@/client/features/work-items/hooks/use-work-item-order";
import {
  reorderHint,
  reorderStep,
  startsReorderDrag,
} from "@/client/features/work-items/lib/reorder";
import {
  rowDateOf,
  type RowLead,
  rowLeadOf,
} from "@/client/features/work-items/lib/row-columns";
import { hasClockText } from "@/client/features/work-items/lib/run-labels";
import {
  type SettingsTarget,
  settingsTarget,
} from "@/client/features/work-items/lib/settings-link";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
import {
  productAttribute,
  type ProductOption,
} from "@/client/features/work-items/lib/work-item-product";
import {
  DONE_CAPPED_TEXT,
  doneListEnd,
  nextDoneLimit,
  type WorkItemView,
} from "@/client/features/work-items/lib/work-item-views";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";
import { EASE_OUT, ROW_PRESENCE, SELECTION_FADE } from "@/client/lib/motion";
import { isApplePlatform } from "@/client/lib/shortcut";
import { cn } from "@/client/lib/utils";
import { formatDate } from "@/shared/date-format";
import { doneEmptyText, unfinishedEmptyText } from "@/shared/empty-text";
import { hasStallReason, type RowNote, rowNoteOf } from "@/shared/run-labels";
import {
  groupWorkItems,
  SECTION_ORDER,
  type SectionFactory,
  type SectionId,
  sectionNote,
} from "@/shared/work-item-sections";

const CROSSFADE = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.2, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } },
} as const;

// 行と区切りが、高さごと出入りする動き。
// 状態が変わった行は、元の区切りで縮んで消え、新しい区切りで伸びて入る。
// 区切りをまたいで `layout` で滑らせないのは、間の区切りの行を飛び越えて動き、並べ替えと見分けがつかないため。
const HEIGHT_PRESENCE = {
  initial: { height: 0, opacity: 0 },
  animate: { height: "auto", opacity: 1 },
  exit: { height: 0, opacity: 0 },
} as const;

// 並べ替えで、ほかの行が場所を空ける動きと、⌥+↑↓ や保存の失敗で行が滑る動き。
// ドラッグ中に何度も割り込まれるので、選択の印の動き(SELECTION_SLIDE、0.4 秒)より短くする。
const REORDER_SLIDE: Transition = { duration: 0.2, ease: EASE_OUT };

// 置いた行が、空いた場所へ収まる動き。
// motion は、この戻りを時間ではなくばねで動かす。減衰を 2√剛性 より少し大きくして、行き過ぎないようにする。
// 剛性は、REORDER_SLIDE(EASE_OUT)にそろえ、0.1 秒で9割まで寄り、約 0.2 秒で止まる硬さにする。
// 止める判定(restDelta)は、既定の 1px では終わり際に跳んで見えるので、0.5px にする。
// 離したときの速さをばねに足さない(`dragMomentum={false}`)ので、止まった状態から始まり、行き過ぎない。
const REORDER_DROP = {
  bounceStiffness: 1500,
  bounceDamping: 78,
  restDelta: 0.5,
} as const;

// 動きを減らす設定のときに、置いた行をすぐ収める値。
// この戻りは MotionConfig の `reducedMotion` を読まないので、ばねを硬く、減衰を大きくして、1フレームで止める。
// motion 自身が「弾まない」ときに使う値と同じ(VisualElementDragControls)。
const REORDER_DROP_INSTANT = {
  bounceStiffness: 1_000_000,
  bounceDamping: 10_000_000,
} as const;

// 一覧の外へ引っ張ったときに、行が付いてくる割合。少しだけ付いてきて、離すと戻る。
const REORDER_DRAG_ELASTIC = 0.1;

// 行の枠。区切り線は疑似要素で引く。border だと、高さ 0 まで縮んでも線の分だけ残るため。
// つかんでいる間と、置いた行が収まるまでは、ホバーと押したときの色を出さない。
// カーソルの下を行が通るたびに色が点くとちらつくうえ、一覧が切らない間は、角の四角い色が丸みの外へはみ出るため。
function rowClassName(reordering: boolean): string {
  return cn(
    "relative isolate transition-colors select-none not-first:before:pointer-events-none not-first:before:absolute not-first:before:inset-x-0 not-first:before:top-0 not-first:before:h-px not-first:before:bg-border",
    !reordering && "hover:bg-accent/60 active:bg-accent",
  );
}

// 行のプロダクト名。頭文字の印は置かない。すぐ隣の名前の最初の1字と同じことを言うため。名前は1行で切り、行の高さを変えない。
function RowProduct({ product }: { product: ProductOption }) {
  return <span className="min-w-0 truncate">{product.name}</span>;
}

// タイトルの下に付け足す行。状態ごとの中身は rowNoteOf が決める。
// 実行の情報にツールチップは付けない。失敗の理由も、ここに文で出す。
// 設定の画面で解く印の文(`settingsTarget`)は、そのプロダクトの設定の画面の、リポジトリの行へのリンクにする。CI の判断、案の確認、リポジトリの準備の状況は、そこで見るため。
// タイトルとの間隔(pt-0.5)は、高さが動く箱(BelowFieldReveal)の中に持たせる。
function RowNoteLine({
  id,
  note,
  now,
  target,
}: {
  id: string;
  note: RowNote;
  now: number;
  target: SettingsTarget | null;
}) {
  return (
    <p
      id={id}
      className="pt-0.5 text-[13px] text-pretty text-muted-foreground tabular-nums"
    >
      {note.kind === "progress" && <ProgressNote progress={note} now={now} />}
      {note.kind === "pull_request" && (
        // 行全体を覆うタイトルのリンクより上に重ね、PR のリンクを押せるようにする。
        <span className="relative z-10">
          <ExternalLink href={note.url}>
            <Phrases text={note.text} />
          </ExternalLink>
        </span>
      )}
      {note.kind === "text" &&
        (target === null ? (
          <Phrases text={note.text} />
        ) : (
          // PR のリンクと同じく、行全体を覆うタイトルのリンクより上に重ねる。下線は、乗せたときだけ出す。
          // 設定の画面から戻ったときは、このリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
          // 着いた設定の画面では、`repository` の行がフォーカスを受ける。
          // 文の後ろの設定のアイコンは、行そのものが詳細へのリンクなので、押す先が2つあると分かる手がかりにする(PR の矢印と同じ大きさと色)。
          // タイトルのリンクと同じく、Chrome の URL のドラッグを止める(draggable={false})。並べ替えのつかみと重ならないため。
          <span className="relative z-10">
            <Link
              to="/products/$id/settings"
              params={{ id: target.productId }}
              search={{ repository: target.repository ?? undefined }}
              data-arrival-focus={`/products/${target.productId}/settings`}
              draggable={false}
              className="inline-flex min-w-0 items-center gap-1.5 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <Phrases text={note.text} />
              <SlidersHorizontalIcon
                aria-hidden="true"
                className="size-3 shrink-0 text-muted-foreground"
              />
            </Link>
          </span>
        ))}
    </p>
  );
}

// タイトルの左(狭い幅では番号の隣)に出すもの。何を出すかは rowLeadOf が決める。
function RowLeadLabel({ lead }: { lead: RowLead }) {
  return lead.kind === "kind" ? (
    <KindLabel kind={lead.value} />
  ) : (
    <StatusLabel status={lead.value} />
  );
}

// 行の中身。並べ替えられる行(待機中)と、ほかの区切りの行と、完了の表示の行で共有する。
// 左端の順位の欄(`rankColumn`)は、待機中の行では順位を出し、広い幅の未完了のほかの行では、幅だけを取る。
// 順位が意味を持つのは、ファクトリーが上から着手する待機中だけであるため。
function RowContent({
  item,
  product,
  showProductColumn,
  rankColumn,
  note,
  now,
  link,
}: {
  item: WorkItemSummary;
  product: ProductOption | undefined;
  showProductColumn: boolean;
  rankColumn?: ReactNode;
  note: RowNote | undefined;
  now: number;
  link: {
    describedBy?: string;
    onKeyDown?: (event: KeyboardEvent<HTMLAnchorElement>) => void;
  };
}) {
  const lead = rowLeadOf(item);
  const date = rowDateOf(item);
  const noteId = useId();
  // 進まない理由のある項目は、その理由と直し方がある「実行」のタブへ向ける。ほかは、項目の中身がある「説明」のタブへ向ける。
  const target = hasStallReason(item)
    ? linkOptions({ to: "/items/$id/runs", params: { id: item.id } })
    : linkOptions({ to: "/items/$id", params: { id: item.id } });
  // 付け足しの行は、リンクの説明にも結ぶ。リンクを聞いた人が、開く前に、なぜ進まないかを聞けるように。
  const describedBy = [
    link.describedBy,
    note === undefined ? undefined : noteId,
  ]
    .filter((id) => id !== undefined)
    .join(" ");
  return (
    <div className="flex items-center gap-3 px-4 py-3 text-sm">
      {rankColumn}
      {/* 広い幅では種別(終わった項目では結果)をタイトルの左に、狭い幅ではタイトルの下に出す。 */}
      {/* 出さない側は display: none なので、読み上げには片方だけが届く。 */}
      <span className="hidden w-19 shrink-0 text-[13px] text-muted-foreground @md:block">
        <RowLeadLabel lead={lead} />
      </span>
      <div className="min-w-0 flex-1">
        {/* 元に戻した行と、⌥+↑↓ で動かした行へ、フォーカスを移す目印(use-delete-work-item.ts、use-work-item-order.ts)。 */}
        {/* この行の詳細から戻ったときは、この行がフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。 */}
        {/* リンクは行全体を覆うので、Chrome の URL のドラッグを止める(draggable={false})。 */}
        {/* タイトルは、広い幅では2行まで、狭い幅では3行まで出す。狭い幅は1行が短く、2行ではタイトルの終わりの意図が隠れるため。 */}
        <Link
          {...target}
          data-work-item-link={item.id}
          data-arrival-focus={`/items/${item.id}`}
          draggable={false}
          aria-describedby={describedBy === "" ? undefined : describedBy}
          onKeyDown={link.onKeyDown}
          className="line-clamp-3 font-medium text-pretty outline-none @md:line-clamp-2 after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 focus-visible:after:ring-inset"
        >
          <Phrases text={item.title} />
        </Link>
        {/* 付け足しは、狭い幅でも、番号と種別とプロダクトの行より上に置く。 */}
        {/* 読み直しで付け足しが出入りしたら(着手できない理由が後から分かったときなど)、高さごと動かす。 */}
        <BelowFieldReveal show={note !== undefined}>
          {note !== undefined && (
            <RowNoteLine
              id={noteId}
              note={note}
              now={now}
              target={settingsTarget(item)}
            />
          )}
        </BelowFieldReveal>
        {/* 狭い幅では、番号、種別(終わった項目では結果)、プロダクトを、タイトルの下の1行に並べる。 */}
        <p className="mt-0.5 flex min-w-0 items-center gap-3 text-[13px] text-muted-foreground @md:hidden">
          <span className="shrink-0 tabular-nums">
            {formatWorkItemNumber(item.number)}
          </span>
          <span className="shrink-0">
            <RowLeadLabel lead={lead} />
          </span>
          {product !== undefined && <RowProduct product={product} />}
        </p>
      </div>
      {/* 番号は、左端の順位の隣には置かない。数字が2つ並ぶと、どちらが何か分からなくなるため。 */}
      {/* 順位と違い、項目を指す名前の一部なので、読み上げにも届ける。広い幅と狭い幅は、display: none で片方だけを出す。 */}
      <span className="hidden w-12 shrink-0 text-[13px] text-muted-foreground tabular-nums @md:block">
        {formatWorkItemNumber(item.number)}
      </span>
      {/* 広い幅では、日付の左に、幅の決まった欄として置く。 */}
      {/* 欄は、生きているプロダクトが1つ以上あるときだけ置き、名前がない行(未定)でも場所を取る。 */}
      {/* 作業項目の増減で列が出入りしないようにするため。 */}
      {showProductColumn && (
        <span className="hidden w-28 shrink-0 text-[13px] text-muted-foreground @md:flex">
          {product !== undefined && <RowProduct product={product} />}
        </span>
      )}
      {/* 日付は、未完了の行では登録した日、終わった行では終わった日にする(rowDateOf)。今年なら年を省く。 */}
      {/* 欄の幅は、年を添えた最も長い日付(2025年12月31日)が、折り返さずに収まる長さにする。 */}
      {/* 分からない日も、欄の幅は取り、列をそろえる。 */}
      {date === null ? (
        <span className="hidden w-[6.5rem] shrink-0 @md:block" />
      ) : (
        <time
          dateTime={date}
          className="hidden w-[6.5rem] shrink-0 text-right text-[13px] whitespace-nowrap text-muted-foreground tabular-nums @md:block"
        >
          {formatDate(new Date(date), new Date(now))}
        </time>
      )}
    </div>
  );
}

// 完了の表示の行の付け足し。完了と中止の行には、何も付け足さない(rowNoteOf)。
const NO_NOTES: ReadonlyMap<string, RowNote> = new Map();

/** 行の描き方のうち、区切りをまたいで同じもの。 */
type RowShared = {
  products: readonly ProductOption[];
  showProductColumn: boolean;
  notes: ReadonlyMap<string, RowNote>;
  now: number;
  reordering: boolean;
};

function TodoRow({
  item,
  shared,
  rank,
  growIn,
  order,
  reduceMotion,
  hintId,
  listRef,
}: {
  item: WorkItemSummary;
  shared: RowShared;
  rank: number | undefined;
  growIn: boolean;
  order: WorkItemOrder;
  reduceMotion: boolean;
  hintId: string;
  listRef: RefObject<HTMLOListElement | null>;
}) {
  const controls = useDragControls();
  const lifted = order.liftedId === item.id;
  const { showProductColumn } = shared;
  // プロダクトの欄が出入りした描画だけ、行の位置の動きを止め、新しい組み方へ一度に替える。
  // 欄の出入りでタイトルの折り返しが変わり、下の行が滑ると、並べ替えと見分けがつかないため。
  // 動きの長さは、描画を確定した後に motion が props から読む。
  // そのため、前の値は描画の最中には直さず、確定した後に直す。
  // 直すのは `useEffect` に限る。`useEffect` の更新は同期の優先度にならず、motion が読んだ後に描き直される。
  // `useLayoutEffect` や `flushSync` にすると、motion が読む前に同期で描き直され、行が滑る。
  // 行を作り直して止めると、リンクのフォーカスと、つかんでいる状態が消える。
  const [shownProductColumn, setShownProductColumn] =
    useState(showProductColumn);
  const productColumnToggled = shownProductColumn !== showProductColumn;
  useEffect(() => {
    setShownProductColumn(showProductColumn);
  }, [showProductColumn]);
  return (
    // 高さを動かして出入りするので、li は枠だけを持ち、並びは中の div に任せる。
    // タイトルのリンクの当たり判定(::after)は、li の relative を基準に、行全体へ広げる。
    // 行全体をリンクにすると、読み上げで行の中身がすべて連結されるため。
    // 位置だけを動かすので、行が増減しても、並べ替えても、文字は伸び縮みしない。
    <Reorder.Item
      value={item.id}
      layout="position"
      // Tab で止まるのはリンクだけにする。motion の、行で Space を押してつかむ操作は使わない。
      tabIndex={undefined}
      // つかむのはマウスだけにする(startsReorderDrag)。
      // motion に押下を任せると、タッチの縦のスクロールを止める touch-action が付くため。
      dragListener={false}
      dragControls={controls}
      dragConstraints={listRef}
      dragElastic={REORDER_DRAG_ELASTIC}
      dragMomentum={false}
      dragTransition={reduceMotion ? REORDER_DROP_INSTANT : REORDER_DROP}
      onPointerDown={(event) => {
        if (startsReorderDrag(event)) controls.start(event);
      }}
      onDragStart={() => order.startDrag(item.id)}
      onDragEnd={() => order.endDrag(item.id)}
      onDragTransitionEnd={() => order.settleDrag(item.id)}
      // 区切りごと入ったときは、区切りが伸びるので、行は伸ばさない(淡い地だけを出す)。
      initial={growIn ? HEIGHT_PRESENCE.initial : false}
      animate={HEIGHT_PRESENCE.animate}
      exit={HEIGHT_PRESENCE.exit}
      transition={{
        ...ROW_PRESENCE,
        layout: productColumnToggled ? { duration: 0 } : REORDER_SLIDE,
      }}
      data-lifted={lifted ? "" : undefined}
      className={cn(
        rowClassName(shared.reordering),
        // つかんでいる間は、行の上と、すぐ下の行の区切り線を消す。
        "data-lifted:before:opacity-0 [[data-lifted]+&]:before:opacity-0",
        // 影を切らないよう、つかんでから収まり、影が消えるまでは、行の外へ描けるようにする。
        order.raisedIds.has(item.id) ? "overflow-visible" : "overflow-hidden",
      )}
    >
      <RowHighlight />
      {/* つかんだ行の地と影。行のホバーの色(CSS の transition)と重ならないよう、別の層に持たせる。 */}
      {/* 色はメニューと、影はダイアログとそろえる。大きさは変えない(文字をにじませないため)。 */}
      <m.span
        aria-hidden="true"
        initial={false}
        animate={{ opacity: lifted ? 1 : 0 }}
        transition={SELECTION_FADE}
        // 消え終わるまで、一覧が影を切らないようにする(order.finishLiftFade)。
        onAnimationComplete={() => {
          if (!lifted) order.finishLiftFade(item.id);
        }}
        className="pointer-events-none absolute inset-0 -z-10 rounded-lg border border-border bg-popover shadow-lg"
      />
      <RowContent
        item={item}
        product={productOf(item.productId, shared.products)}
        showProductColumn={showProductColumn}
        rankColumn={
          // 絞った一覧でも、全体の待機中の中での順位を出す。並び順は全体で1本で、ファクトリーは待機中の項目を上から順に進むため。
          // 順位は、リストの位置として読み上げられるので、目で見る分だけにする。順が替わるとすぐ替える(動かさない)。
          // 狭い幅では、順位をタイトルの1行目に揃える。行の縦の中央だと、状態の行の横に来るため。
          <span
            aria-hidden="true"
            className="w-5 shrink-0 text-right text-[13px] text-muted-foreground tabular-nums @max-md:self-start @max-md:leading-5"
          >
            {rank}
          </span>
        }
        note={shared.notes.get(item.id)}
        now={shared.now}
        link={{
          describedBy: hintId,
          onKeyDown(event) {
            const step = reorderStep(event);
            if (step === undefined) return;
            // 端で押しても、ブラウザのスクロールに渡さない。
            event.preventDefault();
            order.moveByKey(item.id, step);
          },
        }}
      />
    </Reorder.Item>
  );
}

// 並べ替えない区切り(待機中のほか)の行と、完了の表示の行。`rankSpace` なら、広い幅で順位の欄の幅だけを取る。
function PlainRow({
  item,
  shared,
  growIn,
  rankSpace,
}: {
  item: WorkItemSummary;
  shared: RowShared;
  growIn: boolean;
  rankSpace: boolean;
}) {
  return (
    <m.li
      initial={growIn ? HEIGHT_PRESENCE.initial : false}
      animate={HEIGHT_PRESENCE.animate}
      exit={HEIGHT_PRESENCE.exit}
      transition={ROW_PRESENCE}
      className={cn(rowClassName(shared.reordering), "overflow-hidden")}
    >
      <RowHighlight />
      <RowContent
        item={item}
        product={productOf(item.productId, shared.products)}
        showProductColumn={shared.showProductColumn}
        rankColumn={
          // 広い幅の未完了の表示では、どの区切りの行も、順位の欄の幅を取る。待機中の区切りだけタイトルが右にずれ、列が揃わないため。
          // 待機中の行がないときも取る。行がなくなった瞬間に、列が動かないようにするため。
          // 狭い幅では取らない。縦に積んだ行は、列として読まれないため。
          rankSpace ? (
            <span
              aria-hidden="true"
              className="hidden w-5 shrink-0 @md:block"
            />
          ) : undefined
        }
        note={shared.notes.get(item.id)}
        now={shared.now}
        link={{}}
      />
    </m.li>
  );
}

// 行に出すプロダクト。未定の行と、一覧にない ID の行には出さない。
function productOf(
  productId: string | null,
  products: readonly ProductOption[],
): ProductOption | undefined {
  const attribute = productAttribute(productId, products);
  return attribute.kind === "product" ? attribute.product : undefined;
}

// 区切りの見出しの件数。
function CountBadge({ count }: { count: number }) {
  return (
    <span className="rounded-full bg-muted px-2 py-px text-xs font-medium tabular-nums">
      {count}
      <span className="sr-only">件</span>
    </span>
  );
}

const HEADING_CLASS_NAME =
  "flex items-center gap-2 text-[13px] font-semibold text-muted-foreground";

// 並べ替えない区切りの一覧。
function PlainList({
  items,
  shared,
  animateFirstRows,
  growIn,
  rankSpace,
}: {
  items: readonly WorkItemSummary[];
  shared: RowShared;
  animateFirstRows: boolean;
  growIn: boolean;
  rankSpace: boolean;
}) {
  return (
    <ol className="overflow-hidden rounded-xl border border-border">
      <AnimatePresence initial={animateFirstRows}>
        {items.map((item) => (
          <PlainRow
            key={item.id}
            item={item}
            shared={shared}
            growIn={growIn}
            rankSpace={rankSpace}
          />
        ))}
      </AnimatePresence>
    </ol>
  );
}

// 1つの区切り。出入りは高さで動かす。区切りの上の隙間も、区切りの側に持たせて一緒に畳む。
function SectionFrame({
  headingId,
  clip,
  children,
}: {
  headingId: string;
  clip: boolean;
  children: ReactNode;
}) {
  return (
    <m.section
      aria-labelledby={headingId}
      {...HEIGHT_PRESENCE}
      transition={ROW_PRESENCE}
      // 高さを動かす間、はみ出しを切る。
      // つかんだ行の影は切らないよう、つかんでから、置いた行が収まって影が消えるまでは切らない。
      className={cn(clip && "overflow-clip")}
    >
      <div className="pt-9">{children}</div>
    </m.section>
  );
}

function Section({
  id,
  items,
  shared,
  order,
  animateFirstRows,
  enteredLate,
  reduceMotion,
  hintId,
  factory,
}: {
  id: SectionId;
  items: readonly WorkItemSummary[];
  shared: RowShared;
  order: WorkItemOrder;
  animateFirstRows: boolean;
  enteredLate: boolean;
  reduceMotion: boolean;
  hintId: string;
  factory: SectionFactory | undefined;
}) {
  const headingId = useId();
  const listRef = useRef<HTMLOListElement>(null);
  const note = sectionNote(id, factory);
  // 区切りごと後から入ったか。入った時点で決め、その後は変えない。
  const [late] = useState(enteredLate);
  const animateRows = animateFirstRows || late;
  // 区切りの最初の描画を終えたか。
  const rendered = useRef(false);
  useEffect(() => {
    rendered.current = true;
  }, []);
  // 行を伸ばすかは、行ごとに、行が入った描画で決める(`initial` は入ったときにだけ読まれる)。
  // 後から入った区切りと同じ描画で入った行は、区切りが伸びるので、行は伸ばさず、淡い地だけを出す。
  // 区切りが入った後に足された行は、区切りの中で伸びて入る。
  const growRows = !late || rendered.current;
  return (
    <SectionFrame headingId={headingId} clip={!shared.reordering}>
      <div className="mb-2.5 flex items-center gap-3">
        <h2 id={headingId} className={HEADING_CLASS_NAME}>
          <SectionLabel section={id} />
          <CountBadge count={items.length} />
        </h2>
        {/* 待機中の順の意味(自動進行が切れていれば、着手されないこと)と、保留が着手されないことを、見出しの横に添える。見出しの名前に混ざらないよう、h2 の外に置く。 */}
        {note !== undefined && (
          <p className="min-w-0 text-[13px] text-muted-foreground">
            <Phrases text={note} />
          </p>
        )}
      </div>
      {id === "todo" ? (
        <Reorder.Group
          as="ol"
          axis="y"
          ref={listRef}
          values={[...order.reorderableIds]}
          onReorder={order.reorder}
          onPointerDownCapture={order.clickGuard.onPointerDownCapture}
          onClickCapture={order.clickGuard.onClickCapture}
          // 行の地が角の丸みからはみ出ないよう切る。つかんだ行の影は切らないよう、つかんでから、置いた行が収まって影が消えるまでは切らない。
          className={cn(
            "rounded-xl border border-border",
            !shared.reordering && "overflow-hidden",
          )}
        >
          {/* 最初からある行は動かさず、あとから入った行だけを動かす。 */}
          {/* 空の一覧に最初の行が入るときも、あとから入った行なので動かす。 */}
          <AnimatePresence initial={animateRows}>
            {items.map((item) => (
              <TodoRow
                key={item.id}
                item={item}
                shared={shared}
                rank={order.ranks.get(item.id)}
                growIn={growRows}
                order={order}
                reduceMotion={reduceMotion}
                hintId={hintId}
                listRef={listRef}
              />
            ))}
          </AnimatePresence>
        </Reorder.Group>
      ) : (
        <PlainList
          items={items}
          shared={shared}
          animateFirstRows={animateRows}
          growIn={growRows}
          rankSpace
        />
      )}
    </SectionFrame>
  );
}

// 区切りの並び。区切りは「人の出番の順」に上から並べ、項目がない区切りは出さない(groupWorkItems)。
function SectionList({
  order,
  products,
  fixLimit,
  factory,
  animateFirstRows,
  reduceMotion,
}: {
  order: WorkItemOrder;
  products: readonly ProductOption[];
  fixLimit: number | undefined;
  factory: SectionFactory | undefined;
  animateFirstRows: boolean;
  reduceMotion: boolean;
}) {
  const hintId = useId();
  // 最初の描画を終えたか。終えた後に現れた区切りは、後から入った区切りとして動かす。
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);
  // 時刻とともに変わる文(進行中の経った時間、一時停止の解除の時刻)を出す行があるときだけ、分の境目ごとに描き直す。
  const now = useMinuteClock(
    order.items.some((item) => item.run !== null && hasClockText(item.run)),
  );
  const notes = new Map(
    order.items.flatMap((item) => {
      const note = rowNoteOf(item, fixLimit, now);
      return note === undefined ? [] : [[item.id, note] as const];
    }),
  );
  const sections = new Map(
    groupWorkItems(order.items).map((section) => [section.id, section.items]),
  );
  const shared: RowShared = {
    products,
    showProductColumn: products.length > 0,
    notes,
    now,
    // つかんだ行は、置いて収まり、影が消えるまで raisedIds に残る。
    reordering: order.raisedIds.size > 0,
  };
  return (
    <>
      {/* 最初からある区切りは動かさない。後から入った区切りと、空になった区切りだけを動かす。 */}
      {/* 区切りごとに出入りの枠を置き、入る区切りも消えていく区切りも、並びの中の自分の場所で動かす。 */}
      {/* 1つの枠にまとめると、消えていく区切りが元の位置に残り、後ろの区切りが入れ替わって入るため(例: 一時停止が進行中の下に入る)。 */}
      {SECTION_ORDER.map((id) => {
        const items = sections.get(id);
        return (
          <AnimatePresence key={id} initial={false}>
            {items !== undefined && (
              <Section
                key={id}
                id={id}
                items={items}
                shared={shared}
                order={order}
                animateFirstRows={animateFirstRows}
                enteredLate={mounted.current}
                reduceMotion={reduceMotion}
                hintId={hintId}
                factory={factory}
              />
            )}
          </AnimatePresence>
        );
      })}
      {/* 待機中の行のリンクに結び付ける、並べ替えの操作の説明。目には見せない。 */}
      {/* 待機中の区切りが出入りしても残るよう、区切りの外に置く。 */}
      <p id={hintId} hidden>
        {reorderHint(isApplePlatform(navigator.userAgent))}
      </p>
      <p aria-live="polite" className="sr-only">
        {order.announcement}
      </p>
    </>
  );
}

// 追加のボタンの名前も場所も、文に書かない。狭い幅ではアイコンだけになり、名前が見えなくなるため。
// 右上と同じボタンも、ここに重ねて置かない。
// 未完了と完了の空の表示は、同じ高さにする(min-h-44)。両方が 0 件のときに切り替えると、点線の箱の高さが跳ぶため。
// ライトの点線は、区切り線の色だと白に沈むので、薄めた文字の色にし、ダークと同じくらい見えるようにする。
// `hint` は、空の理由の下に添える一文。省くと、理由の一文だけにする。
function EmptyState({ text, hint }: { text: string; hint?: string }) {
  return (
    <div className="mt-9 flex min-h-44 flex-col items-center justify-center rounded-xl border border-dashed border-muted-foreground/30 px-6 py-10 text-center dark:border-border">
      <p className="font-medium text-pretty">
        <Phrases text={text} />
      </p>
      {hint !== undefined && (
        <p className="mt-1.5 text-sm text-pretty text-muted-foreground">
          <Phrases text={hint} />
        </p>
      )}
    </div>
  );
}

// この画面で、一覧が空だったことがあるか。あれば、一覧が空から入れ替わって現れる行を動かす。
// 描画の最中は読むだけにする。入れ替わりの待ちの間に再描画されても、値が戻らないようにするため。
function useHasBeenEmpty(count: number): boolean {
  const hasBeenEmpty = useRef(count === 0);
  useEffect(() => {
    if (count === 0) hasBeenEmpty.current = true;
  }, [count]);
  return hasBeenEmpty.current;
}

// 空の表示と一覧を入れ替える。大きさが違うので、伸び縮みさせず、不透明度で入れ替える。
function ListOrEmpty({
  empty,
  emptyState,
  list,
}: {
  empty: boolean;
  emptyState: ReactNode;
  list: ReactNode;
}) {
  return (
    <AnimatePresence initial={false} mode="wait">
      {empty ? (
        <m.div key="empty" {...CROSSFADE}>
          {emptyState}
        </m.div>
      ) : (
        <m.div key="list" {...CROSSFADE}>
          {list}
        </m.div>
      )}
    </AnimatePresence>
  );
}

/**
 * 作業項目の一覧の画面の枠。見出し、追加のボタン、未完了と完了のタブを持ち、表示の本文を `children` に描く。
 *
 * 全体の一覧(`/` と `/done`)と、プロダクトのページ(`/products/$id` と `/products/$id/done`)で使う。どちらも同じ形にする。
 * 2つの表示をまたいで残るよう、2つの表示の親のルートが描く。タブの下線が、作り直されずに滑って移るようにするため。
 * `title` は見出しで、全体の一覧は「作業項目」、プロダクトのページはプロダクトの名前である。
 * `toolbar` は上の帯の右端で、追加のボタンの後ろに置くもの(プロダクトのページの「プロダクトの設定」)、`commands` は ⌘K に足す、この画面のコマンドである。
 * `view` は開いている表示、`links` は表示ごとの行き先(`linkOptions` で作る)である。
 * `children` は、開いている表示の本文(`UnfinishedWorkItems` か `DoneWorkItems`)である。
 */
export function WorkItemsPage({
  title,
  toolbar,
  commands,
  view,
  links,
  children,
}: {
  title: string;
  toolbar?: ReactNode;
  commands?: PageCommandGroup;
  view: WorkItemView;
  links: Readonly<Record<WorkItemView, LinkOptions>>;
  children: ReactNode;
}) {
  return (
    <Page
      title={title}
      toolbar={
        // 主な操作(塗った追加のボタン)を先に、補う操作を後に並べる。
        <div className="flex items-center gap-1 max-sm:gap-0.5">
          <AddWorkItemButton />
          {toolbar}
        </div>
      }
      commands={commands}
      tabs={
        <PageTabs
          label="表示"
          tabs={[
            { label: "未完了", link: links.unfinished },
            { label: "完了", link: links.done },
          ]}
          current={view === "unfinished" ? 0 : 1}
        />
      }
    >
      {children}
    </Page>
  );
}

/**
 * 未完了の表示。終わっていない項目を、状態の区切りに分けて並べる。
 *
 * `items` は並び順の一覧で、絞らずに全件を渡す(絞るのは `useWorkItemOrder`)。
 * `products` は生きているプロダクトの一覧で、行のプロダクト名を引くのに使う。プロダクトのページでは空にし、行にプロダクト名を出さない(すべて同じプロダクトのため)。
 * `productId` を渡すと、そのプロダクトの項目だけを並べる。
 * `doneCount` は、同じ範囲の終わった項目の数で、空の表示の文を決めるのに使う。
 * `fixLimit` は直しの上限で、進行中の行の段階に添える。ファクトリーの状態が読めていなければ undefined。
 * `factory` は、自動進行の入切と、枠を使っているリポジトリの準備の流れ(`sectionFactory`)で、待機中の見出しの横の文を決める。ファクトリーの状態が読めていなければ undefined。
 */
export function UnfinishedWorkItems({
  items,
  products,
  productId,
  doneCount,
  fixLimit,
  factory,
}: {
  items: readonly WorkItemSummary[];
  products: readonly ProductOption[];
  productId: string | undefined;
  doneCount: number;
  fixLimit: number | undefined;
  factory: SectionFactory | undefined;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const order = useWorkItemOrder(items, productId);
  // 空かどうかは、この画面に並べる件数で決める。
  const shownCount = order.items.length;
  const hasBeenEmpty = useHasBeenEmpty(shownCount);
  return (
    <ListOrEmpty
      empty={shownCount === 0}
      emptyState={
        <EmptyState
          text={unfinishedEmptyText(productId !== undefined, doneCount)}
          hint="追加した項目は、ここに並びます。"
        />
      }
      list={
        <SectionList
          order={order}
          products={products}
          fixLimit={fixLimit}
          factory={factory}
          animateFirstRows={hasBeenEmpty}
          reduceMotion={reduceMotion}
        />
      }
    />
  );
}

/**
 * 完了の表示。終わった(完了か中止の)項目を、区切らずに、終わった新しい順に並べる。
 *
 * 行の左には結果を、右端には終わった日を出す。タイトルの下には何も付け足さないので、行は1行になる。順位の欄は置かず、並べ替えもしない。
 * `items` は、サーバーが終わった新しい順に返したまま渡す。
 * `products` は生きているプロダクトの一覧で、行のプロダクト名を引くのに使う。プロダクトのページでは空にする。
 * `inProduct` は、プロダクトのページか。空の表示の文を決めるのに使う。
 * `limit` は読んだ件数で、`hasMore` は、その後に続きがあるか。続きがあれば、一覧の下に「さらに表示」を置く。
 * `onShowMore` は、読む件数を受け取って読み直す関数。件数は URL に置き(読み直しと「戻る」で同じ件数を読むため)、読み終えると `limit` に届く。
 */
export function DoneWorkItems({
  items,
  products,
  inProduct,
  limit,
  hasMore,
  onShowMore,
}: {
  items: readonly WorkItemSummary[];
  products: readonly ProductOption[];
  inProduct: boolean;
  limit: number;
  hasMore: boolean;
  onShowMore: (limit: number) => void;
}) {
  const hasBeenEmpty = useHasBeenEmpty(items.length);
  // 「さらに表示」で足す最初の行の位置と、読む件数。読み終えた描画で、その行のリンクへフォーカスを移す。
  // 押したボタンは、続きがなくなると消えるので、キーボードで続きを読めるよう、足した行へ移す。
  // 読み終えたかは、URL の件数が届いたかで決める。移動の Promise が解決する時と、描画の時はそろわないため。
  const pending = useRef<{ index: number; limit: number }>(undefined);
  useEffect(() => {
    const wait = pending.current;
    if (wait === undefined || limit < wait.limit) return;
    pending.current = undefined;
    const item = items[wait.index];
    // 行が増えなかったとき(読む間に消されたときなど)は、ボタンが消えていれば、行き場を失ったフォーカスを見出しへ移す。
    if (item === undefined) {
      focusMainHeadingIfLost();
      return;
    }
    document
      .querySelector<HTMLElement>(
        `[data-work-item-link="${CSS.escape(item.id)}"]`,
      )
      ?.focus();
  }, [items, limit]);
  const showMore = () => {
    // 読んでいる間に重ねて押しても、もう一度は読まない。
    if (pending.current !== undefined) return;
    const next = nextDoneLimit(limit);
    pending.current = { index: items.length, limit: next };
    onShowMore(next);
  };
  const end = doneListEnd(hasMore, limit);
  // 経った時間を出す行はないので、時計は動かさない。
  // 日付の年を省くかどうかは、表示を描いた時刻で決める。
  const now = useMinuteClock(false);
  const shared: RowShared = {
    products,
    showProductColumn: products.length > 0,
    notes: NO_NOTES,
    now,
    reordering: false,
  };
  return (
    <ListOrEmpty
      empty={items.length === 0}
      emptyState={<EmptyState text={doneEmptyText(inProduct)} />}
      list={
        // 見出しの代わりに、タブの並びとの間を区切りの上の余白(SectionFrame)とそろえる。
        <div className="pt-9">
          {/* 最初からある行は動かさず、読み直しと「さらに表示」で後から入った行だけを伸ばす。 */}
          <PlainList
            items={items}
            shared={shared}
            animateFirstRows={hasBeenEmpty}
            growIn
            rankSpace={false}
          />
          {/* 読んでいる間も、前の一覧とボタンを出したまま待つ(待ちの表示は出さない)。 */}
          {end === "more" && (
            <div className="mt-4 flex justify-center">
              <Button variant="ghost" onClick={showMore}>
                さらに表示
              </Button>
            </div>
          )}
          {/* 上限まで読んだら、続きがあることを隠さず、文で伝える。ボタンと同じ位置に置く。 */}
          {end === "capped" && (
            <p className="mt-4 text-center text-sm text-pretty text-muted-foreground">
              <Phrases text={DONE_CAPPED_TEXT} />
            </p>
          )}
        </div>
      }
    />
  );
}
