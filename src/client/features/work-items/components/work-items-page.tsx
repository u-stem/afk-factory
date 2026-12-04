import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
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
import { Phrases } from "@/client/components/phrases";
import { ProductMark } from "@/client/components/product-mark";
import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import { AddWorkItemButton } from "@/client/features/work-items/components/add-work-item-button";
import {
  KindLabel,
  SectionLabel,
} from "@/client/features/work-items/components/kind-status-label";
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
  type RowNote,
  rowNoteOf,
  SECTION_LABELS,
} from "@/client/features/work-items/lib/run-labels";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
import {
  productAttribute,
  type ProductOption,
} from "@/client/features/work-items/lib/work-item-product";
import {
  groupWorkItems,
  type SectionId,
} from "@/client/features/work-items/lib/work-item-sections";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { formatMinutes } from "@/client/lib/duration";
import {
  EASE_OUT,
  HEIGHT_REVEAL,
  ROW_HIGHLIGHT_FADE,
  ROW_PRESENCE,
  SELECTION_FADE,
  SIDEBAR_LABEL_TRANSITION,
} from "@/client/lib/motion";
import { isApplePlatform } from "@/client/lib/shortcut";
import { cn } from "@/client/lib/utils";

const dateFormat = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium" });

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

// 行のプロダクト名。印は飾りで、名前を文字で出す。名前は1行で切り、行の高さを変えない。
function RowProduct({ product }: { product: ProductOption }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <ProductMark name={product.name} size="sm" />
      <span className="truncate">{product.name}</span>
    </span>
  );
}

// タイトルの下に付け足す行。状態ごとの中身は rowNoteOf が決める。
// 実行の情報にツールチップは付けない。失敗の理由も、ここに文で出す。
// タイトルとの間隔(pt-0.5)は、高さが動く箱(BelowFieldReveal)の中に持たせる。
function RowNoteLine({ note, now }: { note: RowNote; now: number }) {
  return (
    <p className="pt-0.5 text-[13px] text-pretty text-muted-foreground tabular-nums">
      {note.kind === "progress" && (
        <>
          {/* 段階が替わったら、前の文を一度に置き換え、新しい文がその場で現れる(key が文)。 */}
          {/* 最初からある行は、行の AnimatePresence の initial={false} で、現れる動きを飛ばす。読み直しでは key が同じなので動かない。 */}
          <m.span
            key={note.phase}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={SELECTION_FADE}
          >
            <Phrases text={note.phase} />
          </m.span>
          {" · "}
          {/* 経った時間は1分ごとに変える(useMinuteClock)。毎秒は変えない。 */}
          <Phrases text={formatMinutes(now - Date.parse(note.startedAt))} />
        </>
      )}
      {note.kind === "pull_request" && (
        // 行全体を覆うタイトルのリンクより上に重ね、PR のリンクを押せるようにする。
        <span className="relative z-10">
          <ExternalLink href={note.url}>
            <Phrases text={note.text} />
          </ExternalLink>
        </span>
      )}
      {note.kind === "text" && <Phrases text={note.text} />}
    </p>
  );
}

// 行の中身。並べ替えられる行(待機中)と、ほかの区切りの行で共有する。
// 左端の順位の欄(`rankColumn`)は、待機中の行にだけ置く。順位が意味を持つのは、ファクトリーが上から着手する待機中だけであるため。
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
  return (
    <div className="flex items-center gap-3 px-4 py-3 text-sm">
      {rankColumn}
      {/* 広い幅では種別をタイトルの左に、狭い幅ではタイトルの下に出す。 */}
      {/* 出さない側は display: none なので、読み上げには片方だけが届く。 */}
      <span className="hidden w-16 shrink-0 text-[13px] text-muted-foreground @md:block">
        <KindLabel kind={item.kind} />
      </span>
      <div className="min-w-0 flex-1">
        {/* 元に戻した行と、⌥+↑↓ で動かした行へ、フォーカスを移す目印(use-delete-work-item.ts、use-work-item-order.ts)。 */}
        {/* この行の詳細から戻ったときは、この行がフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。 */}
        {/* リンクは行全体を覆うので、Chrome の URL のドラッグを止める(draggable={false})。 */}
        <Link
          to="/items/$id"
          params={{ id: item.id }}
          data-work-item-link={item.id}
          data-arrival-focus={`/items/${item.id}`}
          draggable={false}
          aria-describedby={link.describedBy}
          onKeyDown={link.onKeyDown}
          className="line-clamp-2 font-medium text-pretty outline-none after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 focus-visible:after:ring-inset"
        >
          <Phrases text={item.title} />
        </Link>
        {/* 付け足しは、狭い幅でも、番号と種別とプロダクトの行より上に置く。 */}
        {/* 読み直しで付け足しが出入りしたら(着手できない理由が後から分かったときなど)、高さごと動かす。 */}
        <BelowFieldReveal show={note !== undefined}>
          {note !== undefined && <RowNoteLine note={note} now={now} />}
        </BelowFieldReveal>
        {/* 狭い幅では、番号、種別、プロダクトを、タイトルの下の1行に並べる。 */}
        <p className="mt-0.5 flex min-w-0 items-center gap-3 text-[13px] text-muted-foreground @md:hidden">
          <span className="shrink-0 tabular-nums">
            {formatWorkItemNumber(item.number)}
          </span>
          <span className="shrink-0">
            <KindLabel kind={item.kind} />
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
      <time
        dateTime={item.createdAt}
        className="hidden w-[5.5rem] shrink-0 text-right text-[13px] text-muted-foreground tabular-nums @md:block"
      >
        {dateFormat.format(new Date(item.createdAt))}
      </time>
    </div>
  );
}

// 入ったばかりの行だけ、淡い地が消えていく。最初からある行は、この動きを飛ばして透明で描かれる。
function RowHighlight() {
  return (
    <m.span
      aria-hidden="true"
      initial={{ opacity: 1 }}
      animate={{ opacity: 0 }}
      transition={ROW_HIGHLIGHT_FADE}
      className="pointer-events-none absolute inset-0 -z-10 bg-primary/10 dark:bg-primary/20"
    />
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
          <span
            aria-hidden="true"
            className="w-5 shrink-0 text-right text-[13px] text-muted-foreground tabular-nums"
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

// 並べ替えない区切り(待機中のほか)の行。順位の欄は置かない。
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
      className={cn(rowClassName(shared.reordering), "overflow-hidden")}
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

// 「終わった項目」の区切りの見出しと中身。既定で畳む。
// 見出しは押せるボタンで、左の矢印が、開くと下を向く。
function FinishedSection({
  headingId,
  items,
  shared,
}: {
  headingId: string;
  items: readonly WorkItemSummary[];
  shared: RowShared;
}) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  return (
    <>
      <h2 id={headingId} className={HEADING_CLASS_NAME}>
        {/* 輪は箱の外へ 3px 出る。区切りの切る縁(4px)の内側に収める。 */}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((current) => !current)}
          className="inline-flex items-center gap-2 rounded-sm outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {/* 矢印と名前の間は、ほかの見出しのアイコンと名前の間(IconLabel)とそろえる。 */}
          <span className="inline-flex items-center gap-1.5">
            {/* 動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。 */}
            <m.span
              aria-hidden="true"
              className="inline-flex"
              initial={false}
              animate={{ rotate: open ? 90 : 0 }}
              transition={SIDEBAR_LABEL_TRANSITION}
            >
              <ChevronRightIcon className="size-3.5 shrink-0" />
            </m.span>
            <Phrases text={SECTION_LABELS.finished} />
          </span>
          <CountBadge count={items.length} />
        </button>
      </h2>
      {/* `aria-controls` の先は、畳んでいる間も残す。 */}
      <div id={contentId}>
        <AnimatePresence initial={false}>
          {open && (
            // 中身は高さごと出し入れする。動きを減らす設定では、高さはすぐ変わり、不透明度だけが動く。
            // 見出しとの隙間も、中身の側に持たせて一緒に畳む。
            <m.div
              className="overflow-clip [overflow-clip-margin:4px]"
              {...HEIGHT_PRESENCE}
              transition={HEIGHT_REVEAL}
            >
              <div className="pt-2.5">
                {/* 開いたときに中にある行は、元からある行なので動かさない。 */}
                <PlainList
                  items={items}
                  shared={shared}
                  animateFirstRows={false}
                  growIn
                />
              </div>
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </>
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
      // はみ出しは切るが、切る縁を箱の 4px 外にする。見出しのボタンのフォーカスの輪(3px)が、箱の端で切れないため。
      // つかんだ行の影は切らないよう、つかんでから、置いた行が収まって影が消えるまでは切らない。
      className={cn(clip && "overflow-clip [overflow-clip-margin:4px]")}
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
}: {
  id: SectionId;
  items: readonly WorkItemSummary[];
  shared: RowShared;
  order: WorkItemOrder;
  animateFirstRows: boolean;
  enteredLate: boolean;
  reduceMotion: boolean;
  hintId: string;
}) {
  const headingId = useId();
  const listRef = useRef<HTMLOListElement>(null);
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
      {id === "finished" ? (
        <FinishedSection headingId={headingId} items={items} shared={shared} />
      ) : (
        <>
          <h2 id={headingId} className={cn(HEADING_CLASS_NAME, "mb-2.5")}>
            <SectionLabel section={id} />
            <CountBadge count={items.length} />
          </h2>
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
            />
          )}
        </>
      )}
    </SectionFrame>
  );
}

// 区切りの並び。区切りは「人の出番の順」に上から並べ、項目がない区切りは出さない(groupWorkItems)。
function SectionList({
  order,
  products,
  fixLimit,
  animateFirstRows,
  reduceMotion,
}: {
  order: WorkItemOrder;
  products: readonly ProductOption[];
  fixLimit: number | undefined;
  animateFirstRows: boolean;
  reduceMotion: boolean;
}) {
  const hintId = useId();
  // 最初の描画を終えたか。終えた後に現れた区切りは、後から入った区切りとして動かす。
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);
  const notes = new Map(
    order.items.flatMap((item) => {
      const note = rowNoteOf(item, fixLimit);
      return note === undefined ? [] : [[item.id, note] as const];
    }),
  );
  // 経った時間を出す行があるときだけ、分の境目ごとに描き直す。
  const now = useMinuteClock(
    [...notes.values()].some((note) => note.kind === "progress"),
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
      <AnimatePresence initial={false}>
        {groupWorkItems(order.items).map((section) => (
          <Section
            key={section.id}
            id={section.id}
            items={section.items}
            shared={shared}
            order={order}
            animateFirstRows={animateFirstRows}
            enteredLate={mounted.current}
            reduceMotion={reduceMotion}
            hintId={hintId}
          />
        ))}
      </AnimatePresence>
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
function EmptyState({ text }: { text: string }) {
  return (
    <div className="mt-9 rounded-xl border border-dashed border-border px-6 py-14 text-center">
      <p className="font-medium text-pretty">
        <Phrases text={text} />
      </p>
      <p className="mt-1.5 text-sm text-pretty text-muted-foreground">
        <Phrases text="追加した項目は、ここに並びます。" />
      </p>
    </div>
  );
}

/**
 * 作業項目の一覧の画面(`/`)。すべてのプロダクトの項目を、状態の区切りに分けて並べる。
 *
 * `items` は並び順の一覧である。
 * `products` は生きているプロダクトの一覧で、行のプロダクト名を引くのに使う。
 * `fixLimit` は直しの上限で、進行中の行の段階に添える。ファクトリーの状態が読めていなければ undefined。
 */
export function WorkItemsPage({
  items,
  products,
  fixLimit,
}: {
  items: readonly WorkItemSummary[];
  products: readonly ProductOption[];
  fixLimit: number | undefined;
}) {
  return (
    <Page
      title="作業項目"
      description="待機中の項目は、上にあるものから順に進みます。"
      actions={<AddWorkItemButton />}
    >
      <WorkItemList
        items={items}
        products={products}
        productId={undefined}
        fixLimit={fixLimit}
        emptyText="作業項目はまだありません。"
      />
    </Page>
  );
}

/**
 * プロダクトのページの、作業項目のタブ(`/products/$id`)の本文。そのプロダクトの項目だけを並べる。
 *
 * 見出し、タブ、見出しの右の「項目を追加」は、タブをまたいで残るよう、プロダクトのページの枠が持つ。
 * `items` は並び順の一覧で、絞らずに全件を渡す(絞るのは `useWorkItemOrder`)。
 * 行にはプロダクト名を出さない(すべて同じプロダクトのため)。
 * `fixLimit` は直しの上限で、ファクトリーの状態が読めていなければ undefined。
 */
export function ProductWorkItemsTab({
  items,
  productId,
  fixLimit,
}: {
  items: readonly WorkItemSummary[];
  productId: string;
  fixLimit: number | undefined;
}) {
  return (
    <WorkItemList
      items={items}
      products={[]}
      productId={productId}
      fixLimit={fixLimit}
      emptyText="このプロダクトの作業項目はまだありません。"
    />
  );
}

function WorkItemList({
  items,
  products,
  productId,
  fixLimit,
  emptyText,
}: {
  items: readonly WorkItemSummary[];
  products: readonly ProductOption[];
  productId: string | undefined;
  fixLimit: number | undefined;
  emptyText: string;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const order = useWorkItemOrder(items, productId);
  const shownCount = order.items.length;
  // この画面で、一覧が空だったことがあるか。あれば、一覧が空から入れ替わって現れる行を動かす。
  // 空かどうかは、この画面に並べる件数で決める。
  // 描画の最中は読むだけにする。入れ替わりの待ちの間に再描画されても、値が戻らないようにするため。
  const hasBeenEmpty = useRef(shownCount === 0);
  useEffect(() => {
    if (shownCount === 0) hasBeenEmpty.current = true;
  }, [shownCount]);

  return (
    // 空の表示と一覧は大きさが違うので、伸び縮みさせず、不透明度で入れ替える。
    <AnimatePresence initial={false} mode="wait">
      {shownCount === 0 ? (
        <m.div key="empty" {...CROSSFADE}>
          <EmptyState text={emptyText} />
        </m.div>
      ) : (
        <m.div key="list" {...CROSSFADE}>
          <SectionList
            order={order}
            products={products}
            fixLimit={fixLimit}
            animateFirstRows={hasBeenEmpty.current}
            reduceMotion={reduceMotion}
          />
        </m.div>
      )}
    </AnimatePresence>
  );
}
