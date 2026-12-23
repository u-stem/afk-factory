import {
  AnimatePresence,
  m,
  type Transition,
  useDragControls,
} from "motion/react";
import { Reorder } from "motion/react-m";
import { type RefObject, useEffect, useState } from "react";

import { RowHighlight } from "@/client/components/row-highlight";
import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import { RowContent } from "@/client/features/work-items/components/work-item-row-content";
import type { WorkItemOrder } from "@/client/features/work-items/hooks/use-work-item-order";
import {
  reorderStep,
  startsReorderDrag,
} from "@/client/features/work-items/lib/reorder";
import { HEIGHT_PRESENCE } from "@/client/features/work-items/lib/row-presence";
import {
  productAttribute,
  type ProductOption,
} from "@/client/features/work-items/lib/work-item-product";
import { EASE_OUT, ROW_PRESENCE, SELECTION_FADE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import type { RowNote } from "@/shared/run-labels";

// 並べ替えで、ほかの行が場所を空ける動きと、⌥+↑↓ や保存の失敗で行が滑る動き。
// ドラッグ中に何度も割り込まれるので、選択の印の動き(SELECTION_SLIDE、0.4秒)より短くする。
const REORDER_SLIDE: Transition = { duration: 0.2, ease: EASE_OUT };

// 置いた行が、空いた場所へ収まる動き。
// motion は、この戻りを時間ではなくばねで動かす。減衰を 2√剛性 より少し大きくして、行き過ぎないようにする。
// 剛性は、REORDER_SLIDE(EASE_OUT)にそろえ、0.1秒で9割まで寄り、約0.2秒で止まる硬さにする。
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
export function rowClassName(reordering: boolean, ownColor = true): string {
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

// 着手待ちの順位。箱の外の左の余白に、行の縦の中央で、箱へ寄せて置く。コードの横の行番号と同じ置き方にする。
// 箱の中には順位の欄を取らないので、どの区切りの行も、中身が同じ左端から始まる。
// 順位は、リストの位置として読み上げられるので、目で見る分だけにする。順が替わるとすぐ替える(動かさない)。
// 絞った一覧でも、全体の着手待ちの中での順位を出す。並び順は全体で1本で、ファクトリーは着手待ちの項目を上から順に進むため。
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

/** 行の描き方のうち、区切りをまたいで同じもの。 */
export type RowShared = {
  products: readonly ProductOption[];
  showProductColumn: boolean;
  notes: ReadonlyMap<string, RowNote>;
  now: number;
  reordering: boolean;
};

// 行に出すプロダクト。未定の行と、一覧にない ID の行には出さない。
export function productOf(
  productId: string | null,
  products: readonly ProductOption[],
): ProductOption | undefined {
  const attribute = productAttribute(productId, products);
  return attribute.kind === "product" ? attribute.product : undefined;
}

export function TodoRow({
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

// 並べ替えない区切り(着手待ちのほか)の行と、終了のタブの行。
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

// 並べ替えない区切りの一覧。
export function PlainList({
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
