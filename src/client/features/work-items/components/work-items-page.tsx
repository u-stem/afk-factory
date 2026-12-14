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
import { detailEntryOf } from "@/client/features/work-items/lib/investigation-result";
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
import {
  hasClockText,
  SECTION_LABELS,
} from "@/client/features/work-items/lib/run-labels";
import {
  type SettingsTarget,
  settingsTarget,
} from "@/client/features/work-items/lib/settings-link";
import { tabEmptyText } from "@/client/features/work-items/lib/tab-empty-text";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
import {
  productAttribute,
  type ProductOption,
} from "@/client/features/work-items/lib/work-item-product";
import {
  DONE_CAPPED_TEXT,
  doneListEnd,
  nextDoneLimit,
} from "@/client/features/work-items/lib/work-item-views";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  LIST_TAB_LABELS,
  LIST_TABS,
  type ListTab,
  sectionsOfTab,
  type SectionTab,
  showsSectionHeadings,
  tabCountOf,
  type TabCounts,
  tabOfItem,
} from "@/client/lib/list-tabs";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";
import { EASE_OUT, ROW_PRESENCE, SELECTION_FADE } from "@/client/lib/motion";
import { isApplePlatform } from "@/client/lib/shortcut";
import { cn } from "@/client/lib/utils";
import { formatDate } from "@/shared/date-format";
import { type RowNote, rowNoteOf } from "@/shared/run-labels";
import {
  abnormalSectionNote,
  groupWorkItems,
  type SectionFactory,
  type SectionId,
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
// 行が自分で色を持たない(`ownColor` が false)ときは、色を別の層(`RowColor`)に持たせる。
function rowClassName(reordering: boolean, ownColor = true): string {
  return cn(
    "relative isolate select-none not-first:before:pointer-events-none not-first:before:absolute not-first:before:inset-x-0 not-first:before:top-0 not-first:before:h-px not-first:before:bg-border",
    ownColor && "transition-colors",
    ownColor && !reordering && "hover:bg-accent/60 active:bg-accent",
  );
}

// 並べ替える箱は切らないので、行の地(`RowColor` と `RowHighlight`)が、箱の角の丸みからはみ出さないよう、
// 先頭の行の上の角と、末尾の行の下の角を、箱の内側の丸みに合わせる。箱の枠(1px)の内側なので、角の丸みから 1px 引く。
// 行を丸めると、横にはみ出す順位の数字まで切れるので、行ではなく、地の層を丸める。行は `group/row` を持つ。
const TODO_ROW_CORNERS =
  "group-first/row:rounded-t-[calc(var(--radius-xl)-1px)] group-last/row:rounded-b-[calc(var(--radius-xl)-1px)]";

// 焦点の輪(タイトルのリンクの ::after)の角を、同じ丸みに合わせる。丸みの出どころは `TODO_ROW_CORNERS` と同じ。
// 並べない区切りの箱は、箱が切るが、輪の四角い角が切られて欠けるので、同じように丸める。
const LINK_RING_CORNERS =
  "group-first/row:after:rounded-t-[calc(var(--radius-xl)-1px)] group-last/row:after:rounded-b-[calc(var(--radius-xl)-1px)]";

// 並べ替える行の、ホバーと押したときの地。行の後ろに敷く。つかんでいる間は出さない(`rowClassName`)。
function RowColor({ reordering }: { reordering: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 transition-colors",
        TODO_ROW_CORNERS,
        !reordering &&
          "group-hover/row:bg-accent/60 group-active/row:bg-accent",
      )}
    />
  );
}

// 待機中の順位。箱の外の左の余白に、行の縦の中央で、箱へ寄せて置く。コードの横の行番号と同じ置き方にする。
// 箱の中には順位の欄を取らないので、どの区切りの行も、中身が同じ左端から始まる。
// 順位は、リストの位置として読み上げられるので、目で見る分だけにする。順が替わるとすぐ替える(動かさない)。
// 絞った一覧でも、全体の待機中の中での順位を出す。並び順は全体で1本で、ファクトリーは待機中の項目を上から順に進むため。
// 余白があるのは、ページの左右の余白(48px)がある幅(`md` 以上)だけ。狭い幅では、箱を縮めず、順位を出さない。
// 余白は、行の外にはみ出すので、行の枠(`overflow-y-clip`)も、区切りの枠(`SectionFrame`)も、横は切らない。
function RankNumber({ rank }: { rank: number | undefined }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute top-1/2 right-full mr-3 hidden -translate-y-1/2 text-[13px] text-muted-foreground tabular-nums md:block"
    >
      {rank}
    </span>
  );
}

// 行のプロダクト名。頭文字の印は置かない。すぐ隣の名前の最初の1字と同じことを言うため。名前は1行で切り、行の高さを変えない。
function RowProduct({ product }: { product: ProductOption }) {
  return <span className="min-w-0 truncate">{product.name}</span>;
}

// タイトルの下に付け足す行。状態ごとの中身は rowNoteOf が決める。
// 実行の情報にツールチップは付けない。失敗の理由も、ここに文で出す。
// 設定の画面で解く印の文(`settingsTarget`)は、そのプロダクトの設定の画面の、リポジトリの行へのリンクにする。設定のファイルがないことと、使えない理由は、そこで見るため。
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
        // 修正依頼に関わる状態(修正待ちなど)は、PR の後ろに、リンクの外の文として添える。
        <>
          <span className="relative z-10">
            <ExternalLink href={note.url}>
              <Phrases text={note.text} />
            </ExternalLink>
          </span>
          {note.after !== undefined && (
            <>
              {" · "}
              <Phrases text={note.after} />
            </>
          )}
        </>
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
      {/* 元の Issue が変わったことは、ほかの文の後ろに、「 · 」で続ける。文はそれ自体が、読み上げの名前になる。 */}
      {note.trailing !== undefined && (
        <>
          {" · "}
          <Phrases text={note.trailing} />
        </>
      )}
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

// 行が開く、詳細のタブ。どのタブへ向けるかは `detailEntryOf` が決める。
function rowTarget(item: WorkItemSummary) {
  switch (detailEntryOf(item)) {
    case "runs":
      return linkOptions({ to: "/items/$id/runs", params: { id: item.id } });
    case "result":
      return linkOptions({ to: "/items/$id/result", params: { id: item.id } });
    case "description":
      return linkOptions({ to: "/items/$id", params: { id: item.id } });
  }
}

// 行の中身。並べ替えられる行(待機中)と、ほかの区切りの行と、終了のタブの行で共有する。
// 箱の中には、順位の欄を取らない。待機中の順位は、箱の外の左(`RankNumber`)に出す。
function RowContent({
  item,
  product,
  showProductColumn,
  note,
  now,
  link,
}: {
  item: WorkItemSummary;
  product: ProductOption | undefined;
  showProductColumn: boolean;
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
  // 進まない理由のある項目は、その理由と直し方がある「状況」のタブへ向ける。結果を読める調査とレビューは、結果のタブへ向ける。
  // ほかは、項目の中身がある「説明」のタブへ向ける。
  const target = rowTarget(item);
  // 付け足しの行は、リンクの説明にも結ぶ。リンクを聞いた人が、開く前に、なぜ進まないかを聞けるように。
  const describedBy = [
    link.describedBy,
    note === undefined ? undefined : noteId,
  ]
    .filter((id) => id !== undefined)
    .join(" ");
  return (
    <div className="flex items-center gap-3 px-4 py-3 text-sm">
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
          className={cn(
            "line-clamp-3 font-medium text-pretty outline-none @md:line-clamp-2 after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 focus-visible:after:ring-inset",
            // 先頭と末尾の行では、焦点の輪の角も、箱の角の丸みに合わせる。
            LINK_RING_CORNERS,
          )}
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
      {/* 日付は、終わっていない行では登録した日、終わった行では終わった日にする(rowDateOf)。今年なら年を省く。 */}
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
        "group/row",
        rowClassName(shared.reordering, false),
        // つかんでいる間は、行の上と、すぐ下の行の区切り線を消す。
        "data-lifted:before:opacity-0 [[data-lifted]+&]:before:opacity-0",
        // 高さの出入りで縦だけを切り、横は切らない。順位の数字が、箱の外の左へはみ出して見えるため。
        // 影を切らないよう、つかんでから収まり、影が消えるまでは、行の外へ描けるようにする。
        order.raisedIds.has(item.id) ? "overflow-visible" : "overflow-y-clip",
      )}
    >
      <RowColor reordering={shared.reordering} />
      <RowHighlight className={TODO_ROW_CORNERS} />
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
      <RankNumber rank={rank} />
      <RowContent
        item={item}
        product={productOf(item.productId, shared.products)}
        showProductColumn={showProductColumn}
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

// 並べ替えない区切り(待機中のほか)の行と、終了のタブの行。
function PlainRow({
  item,
  shared,
  growIn,
}: {
  item: WorkItemSummary;
  shared: RowShared;
  growIn: boolean;
}) {
  return (
    <m.li
      initial={growIn ? HEIGHT_PRESENCE.initial : false}
      animate={HEIGHT_PRESENCE.animate}
      exit={HEIGHT_PRESENCE.exit}
      transition={ROW_PRESENCE}
      className={cn(
        "group/row",
        rowClassName(shared.reordering),
        "overflow-hidden",
      )}
    >
      <RowHighlight />
      <RowContent
        item={item}
        product={productOf(item.productId, shared.products)}
        showProductColumn={shared.showProductColumn}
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
}: {
  items: readonly WorkItemSummary[];
  shared: RowShared;
  animateFirstRows: boolean;
  growIn: boolean;
}) {
  return (
    <ol className="overflow-hidden rounded-xl border border-border">
      <AnimatePresence initial={animateFirstRows}>
        {items.map((item) => (
          <PlainRow key={item.id} item={item} shared={shared} growIn={growIn} />
        ))}
      </AnimatePresence>
    </ol>
  );
}

// 1つの区切り。出入りは高さで動かす。区切りの上の隙間も、区切りの側に持たせて一緒に畳む。
// 名前は、見出しを出していれば見出しから、出していなければ状態の名前から付ける。
function SectionFrame({
  id,
  headingId,
  headingShown,
  clip,
  children,
}: {
  id: SectionId;
  headingId: string;
  headingShown: boolean;
  clip: boolean;
  children: ReactNode;
}) {
  return (
    <m.section
      aria-labelledby={headingShown ? headingId : undefined}
      aria-label={headingShown ? undefined : SECTION_LABELS[id]}
      {...HEIGHT_PRESENCE}
      transition={ROW_PRESENCE}
      // 高さを動かす間、はみ出しを切る。
      // つかんだ行の影は切らないよう、つかんでから、置いた行が収まって影が消えるまでは切らない。
      // 広い幅では、ページの左の余白(48px)の分だけ、左へ広げる。待機中の順位が、切られずに収まるため。箱の位置は変わらない。
      className={cn("md:-ml-12 md:pl-12", clip && "overflow-clip")}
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
  headingShown,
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
  headingShown: boolean;
}) {
  const headingId = useId();
  const listRef = useRef<HTMLOListElement>(null);
  const note = abnormalSectionNote(id, factory);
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
    <SectionFrame
      id={id}
      headingId={headingId}
      headingShown={headingShown}
      clip={!shared.reordering}
    >
      {/* 見出しの行は、見出しを出すときと、伝えることがあるときだけ置く。出入りは、高さで動かす。 */}
      {/* 最初からある行は動かさない。タブにほかの状態の項目が入ったときに、見出しが伸びて現れる。 */}
      {/* 行の下の隙間は、行の側(pb)に持たせる。外(mb)に持たせると、切る箱の外に出て、畳んだときに残る。 */}
      <AnimatePresence initial={false}>
        {(headingShown || note !== undefined) && (
          <m.div
            key="heading"
            {...HEIGHT_PRESENCE}
            transition={ROW_PRESENCE}
            className="overflow-clip"
          >
            <div className="flex items-center gap-3 pb-2.5">
              {headingShown && (
                <h2 id={headingId} className={HEADING_CLASS_NAME}>
                  <SectionLabel section={id} />
                  <CountBadge count={items.length} />
                </h2>
              )}
              {/* 自動進行が切れていて着手されないことを、見出しの横に添える。見出しの名前に混ざらないよう、h2 の外に置く。 */}
              {/* 見出しを出さないタブでは、この文だけを、見出しと同じ位置に置く。 */}
              {note !== undefined && (
                <p className="min-w-0 text-[13px] text-muted-foreground">
                  <Phrases text={note} />
                </p>
              )}
            </div>
          </m.div>
        )}
      </AnimatePresence>
      {id === "todo" ? (
        <Reorder.Group
          as="ol"
          axis="y"
          ref={listRef}
          values={[...order.reorderableIds]}
          onReorder={order.reorder}
          onPointerDownCapture={order.clickGuard.onPointerDownCapture}
          onClickCapture={order.clickGuard.onClickCapture}
          // 順位の数字が箱の外の左へはみ出せるよう、箱は切らない。行の地の角は、地の層が丸める(`TODO_ROW_CORNERS`)。
          className="rounded-xl border border-border"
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
        />
      )}
    </SectionFrame>
  );
}

// タブの区切りの並び。区切りは「人の出番の順」に上から並べ、項目がない区切りは出さない(groupWorkItems)。
// 見出しは、タブに項目のある状態が2つ以上あるときだけ出す(showsSectionHeadings)。
function SectionList({
  tab,
  order,
  products,
  fixLimit,
  factory,
  animateFirstRows,
  reduceMotion,
}: {
  tab: SectionTab;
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
  const tabSections = sectionsOfTab(tab);
  // 並べ替える待機中がこのタブに入るかで、順位の欄を取るかを決める。
  const hasTodo = tabSections.includes("todo");
  const tabItems = order.items.filter((item) => tabOfItem(item) === tab);
  // 時刻とともに変わる文(進行中の経った時間、一時停止の解除の時刻)を出す行があるときだけ、分の境目ごとに描き直す。
  const now = useMinuteClock(
    tabItems.some((item) => item.run !== null && hasClockText(item.run)),
  );
  const notes = new Map(
    tabItems.flatMap((item) => {
      const note = rowNoteOf(item, fixLimit, now);
      return note === undefined ? [] : [[item.id, note] as const];
    }),
  );
  const sections = new Map(
    groupWorkItems(tabItems).map((section) => [section.id, section.items]),
  );
  const headingShown = showsSectionHeadings(sections.size);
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
      {tabSections.map((id) => {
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
                headingShown={headingShown}
              />
            )}
          </AnimatePresence>
        );
      })}
      {/* 待機中の行のリンクに結び付ける、並べ替えの操作の説明。目には見せない。 */}
      {/* 待機中の区切りが出入りしても残るよう、区切りの外に置く。 */}
      {hasTodo && (
        <p id={hintId} hidden>
          {reorderHint(isApplePlatform(navigator.userAgent))}
        </p>
      )}
      <p aria-live="polite" className="sr-only">
        {order.announcement}
      </p>
    </>
  );
}

// 追加のボタンの名前も場所も、文に書かない。狭い幅ではアイコンだけになり、名前が見えなくなるため。
// 右上と同じボタンも、ここに重ねて置かない。
// どのタブの空の表示も、同じ高さにする(min-h-44)。全部のタブが 0 件のときに切り替えると、点線の箱の高さが跳ぶため。
// ライトの点線は、区切り線の色だと白に沈むので、薄めた文字の色にし、ダークと同じくらい見えるようにする。
// 文は一文だけにする。
function EmptyState({ text }: { text: string }) {
  return (
    <div className="mt-9 flex min-h-44 flex-col items-center justify-center rounded-xl border border-dashed border-muted-foreground/30 px-6 py-10 text-center dark:border-border">
      <p className="font-medium text-pretty">
        <Phrases text={text} />
      </p>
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
 * 作業項目の一覧の画面の枠。見出し、追加のボタン、要対応、自動、保留、終了のタブを持ち、タブの本文を `children` に描く。
 *
 * 全体の一覧(`/attention` など)と、プロダクトのページ(`/products/$id/attention` など)で使う。どちらも同じ形にする。
 * 4つのタブをまたいで残るよう、タブの親のルートが描く。タブの下線が、作り直されずに滑って移るようにするため。
 * `title` は見出しで、全体の一覧は「作業項目」、プロダクトのページはプロダクトの名前である。
 * `toolbar` は上の帯の右端で、追加のボタンの後ろに置くもの(プロダクトのページの「プロダクトの設定」)、`commands` は ⌘K に足す、この画面のコマンドである。
 * `tab` は開いているタブ、`links` はタブごとの行き先(`linkOptions` で作る)である。
 * `counts` は、タブの名前に添える数の元になる、区切るタブごとの項目の数である。
 * `children` は、開いているタブの本文(`OpenWorkItems` か `DoneWorkItems`)である。
 */
export function WorkItemsPage({
  title,
  toolbar,
  commands,
  tab,
  counts,
  links,
  children,
}: {
  title: string;
  toolbar?: ReactNode;
  commands?: PageCommandGroup;
  tab: ListTab;
  counts: TabCounts;
  links: Readonly<Record<ListTab, LinkOptions>>;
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
          tabs={LIST_TABS.map((listTab) => ({
            label: LIST_TAB_LABELS[listTab],
            link: links[listTab],
            count: tabCountOf(listTab, counts),
          }))}
          current={LIST_TABS.indexOf(tab)}
        />
      }
    >
      {children}
    </Page>
  );
}

/**
 * 要対応、自動、保留のタブ。そのタブの状態の項目を、状態の区切りに分けて並べる。
 *
 * `tab` は開いているタブ。
 * `items` は並び順の一覧で、絞らずに全件を渡す(絞るのは `useWorkItemOrder`)。
 * `products` は生きているプロダクトの一覧で、行のプロダクト名を引くのに使う。プロダクトのページでは空にし、行にプロダクト名を出さない(すべて同じプロダクトのため)。
 * `productId` を渡すと、そのプロダクトの項目だけを並べる。
 * `firstRun` は、作業項目がまだ1件もないか(`isFirstRun`)。空のタブの文を決めるのに使う。
 * `fixLimit` は直しの上限で、進行中の行の段階に添える。ファクトリーの状態が読めていなければ undefined。
 * `factory` は、自動進行の入切(`sectionFactory`)で、自動進行が切れていることを伝える文を決める。ファクトリーの状態が読めていなければ undefined。
 */
export function OpenWorkItems({
  tab,
  items,
  products,
  productId,
  firstRun,
  fixLimit,
  factory,
}: {
  tab: SectionTab;
  items: readonly WorkItemSummary[];
  products: readonly ProductOption[];
  productId: string | undefined;
  firstRun: boolean;
  fixLimit: number | undefined;
  factory: SectionFactory | undefined;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const order = useWorkItemOrder(items, productId);
  // 空かどうかは、このタブに並べる件数で決める。
  const shownCount = order.items.filter(
    (item) => tabOfItem(item) === tab,
  ).length;
  const hasBeenEmpty = useHasBeenEmpty(shownCount);
  return (
    <ListOrEmpty
      empty={shownCount === 0}
      emptyState={
        <EmptyState
          text={tabEmptyText(tab, productId !== undefined, firstRun)}
        />
      }
      list={
        <SectionList
          tab={tab}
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
 * 終了のタブ。終わった(完了か中止の)項目を、区切らずに、終わった新しい順に並べる。
 *
 * 行の左には結果を、右端には終わった日を出す。タイトルの下には何も付け足さないので、行は1行になる。順位の欄は置かず、並べ替えもしない。
 * `items` は、サーバーが終わった新しい順に返したまま渡す。
 * `products` は生きているプロダクトの一覧で、行のプロダクト名を引くのに使う。プロダクトのページでは空にする。
 * `inProduct` は、プロダクトのページか。空の表示の文を決めるのに使う。
 * `firstRun` は、作業項目がまだ1件もないか(`isFirstRun`)。空の表示の文を決めるのに使う。
 * `limit` は読んだ件数で、`hasMore` は、その後に続きがあるか。続きがあれば、一覧の下に「さらに表示」を置く。
 * `onShowMore` は、読む件数を受け取って読み直す関数。件数は URL に置き(読み直しと「戻る」で同じ件数を読むため)、読み終えると `limit` に届く。
 */
export function DoneWorkItems({
  items,
  products,
  inProduct,
  firstRun,
  limit,
  hasMore,
  onShowMore,
}: {
  items: readonly WorkItemSummary[];
  products: readonly ProductOption[];
  inProduct: boolean;
  firstRun: boolean;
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
  // 終了のタブの行には、状態の文は付かない。付くのは、マージの後に問題が起きて、確認済みにしていない項目の文だけである(`rowNoteOf`)。
  const notes = new Map(
    items.flatMap((item) => {
      const note = rowNoteOf(item, undefined, now);
      return note === undefined ? [] : [[item.id, note] as const];
    }),
  );
  const shared: RowShared = {
    products,
    showProductColumn: products.length > 0,
    notes,
    now,
    reordering: false,
  };
  return (
    <ListOrEmpty
      empty={items.length === 0}
      emptyState={
        <EmptyState text={tabEmptyText("done", inProduct, firstRun)} />
      }
      list={
        // 見出しの代わりに、タブの並びとの間を区切りの上の余白(SectionFrame)とそろえる。
        <div className="pt-9">
          {/* 最初からある行は動かさず、読み直しと「さらに表示」で後から入った行だけを伸ばす。 */}
          <PlainList
            items={items}
            shared={shared}
            animateFirstRows={hasBeenEmpty}
            growIn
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
