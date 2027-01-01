import { Link } from "@tanstack/react-router";
import { ChevronDownIcon, ListTreeIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useId, useState } from "react";

import { BelowFieldReveal } from "@/client/components/form-feedback";
import { ProductMark } from "@/client/components/product-mark";
import { QuietTooltip } from "@/client/components/quiet-tooltip";
import { WrappedText } from "@/client/components/wrapped-text";
import { RowAction } from "@/client/features/work-items/components/row-action";
import { RowStateLabel } from "@/client/features/work-items/components/row-state-label";
import type { RowView } from "@/client/features/work-items/lib/row-view";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { cn } from "@/client/lib/utils";
import { childrenCountText } from "@/shared/children-progress-text";
import { workItemRef } from "@/shared/work-item-ref";

// 行の中の並び。広い幅では1行に、狭い幅では、題を先に、その下に番号と状態を置く。
// 狭い幅で、状態と次にすることが1行に収まらなければ、次にすることだけを、次の行の右端へ送る。
// DOM の順は、どちらの幅でも、題、番号、プロダクト、状態、次にすること、である。
const GRID = cn(
  "flex flex-wrap items-center gap-x-3.5 gap-y-1.5",
  "@xl:grid @xl:gap-y-0",
);
// 広い幅の列。左に、どのタスクかを、右に、今どうで次に何をするかをまとめる。
// 印は番号の隣に置く。右に置くと、状態のない行で、印だけが浮く。
// 印を出さないときは、列ごと除く。空の列を残すと、番号と題の間が、間隔の分だけ広がるため。
const WIDE_COLUMNS = {
  marked:
    "@xl:grid-cols-[3.625rem_auto_minmax(0,1fr)_7rem_8rem] @xl:[grid-template-areas:'number_mark_title_state_action']",
  plain:
    "@xl:grid-cols-[3.625rem_minmax(0,1fr)_7rem_8rem] @xl:[grid-template-areas:'number_title_state_action']",
} as const;

// 行の地と焦点の輪の角を、箱の内側の丸みに合わせる。箱の枠(1px)の内側なので、角の丸みから 1px 引く。
// 着手待ちの箱は、つかんだ行の影を描くために切らないので、行の側で丸める。行は `group/row` を持つ。
const TOP_CORNERS =
  "group-first/row:rounded-t-[calc(var(--radius-xl)-1px)] group-first/row:[&_a]:after:rounded-t-[calc(var(--radius-xl)-1px)]";
const BOTTOM_CORNERS =
  "group-last/row:rounded-b-[calc(var(--radius-xl)-1px)] group-last/row:[&_a]:after:rounded-b-[calc(var(--radius-xl)-1px)]";

/** 題の強さ。要対応は太く、終わったものは細く控えめにする。 */
export type RowWeight = "call" | "plain" | "quiet";

/** 題のリンクに足す、並べ替えの操作。 */
export type RowLinkProps = {
  readonly describedBy?: string;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLAnchorElement>) => void;
};

// 親の、サブタスクの進み具合。終わった分と残りを、濃さの違う印で並べる。終わった親では、数だけを言う。押すと、サブタスクのすべてを開く。
function ProgressToggle({
  progress,
  title,
  open,
  controls,
  onToggle,
}: {
  progress: NonNullable<RowView["progress"]>;
  title: string;
  open: boolean;
  controls: string;
  onToggle: () => void;
}) {
  const { done, total, ended } = progress;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      aria-label={`${title} の${progressText(progress)}`}
      onClick={onToggle}
      // 押せる広さの分(py-1)を、外の余白で打ち消す。ボタンのない行と、高さを揃えるため。
      className="relative z-10 -mx-1.5 -my-1 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 whitespace-nowrap text-muted-foreground tabular-nums outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {/* 数が多いと欄に収まらないので、印は6つまでのときだけ並べる。 */}
      {!ended && total <= 6 && (
        <span aria-hidden="true" className="inline-flex gap-[3px]">
          {Array.from({ length: total }, (_, index) => (
            <span
              key={index}
              className={cn(
                "h-1 w-2 rounded-full",
                index < done ? "bg-foreground/45" : "bg-border",
              )}
            />
          ))}
        </span>
      )}
      {ended ? progressText(progress) : `${done} / ${total}`}
      <ChevronDownIcon
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0 transition-transform",
          open && "rotate-180",
        )}
      />
    </button>
  );
}

// サブタスクの進み具合を、文で言う。
function progressText(progress: NonNullable<RowView["progress"]>): string {
  return progress.ended
    ? `サブタスク${progress.total}件`
    : `サブタスク ${childrenCountText(progress)}`;
}

// 題のリンクの説明に結ぶ、進み具合の文。終わった親では、状態(中止)も言う。
function progressNoteOf(
  progress: NonNullable<RowView["progress"]>,
  state: RowView["state"],
): string {
  const text = progressText(progress);
  return progress.ended && state !== undefined
    ? `${state.label} ${text}`
    : text;
}

// 題のリンクの説明に結ぶ、行のほかの部分の ID。出していないものは undefined。
type PartIds = Readonly<
  Record<"parent" | "reason" | "state" | "action", string | undefined>
>;

function partIdsOf(id: string, view: RowView): PartIds {
  const { parentTitle, reason, state, progress, starts, action } = view;
  const shown = (part: string, on: boolean) =>
    on ? `${id}${part}` : undefined;
  return {
    parent: shown("parent", parentTitle !== undefined),
    reason: shown("reason", reason !== undefined),
    state: shown(
      "state",
      state !== undefined || progress !== null || starts !== undefined,
    ),
    action: shown("action", action !== undefined),
  };
}

const TITLE_WEIGHTS = {
  call: "font-semibold",
  plain: "font-medium",
  quiet: "text-foreground/80",
} as const satisfies Record<RowWeight, string>;

// 題と理由の、印の右に取る字下げ。印の幅(size-3.5)と、文字との隙間(mr-1.5)を足した幅である。
// 2行目も文字の頭に揃え、印の下へ回り込ませないため。
const BESIDE_MARK = "pl-5";

// 自分の行を持つサブタスクの印。題の字下げの中に置く。親の下に並ぶ行には出さない。字下げで分かるためである。
function ChildMark({ note }: { note: string }) {
  return (
    <QuietTooltip content={note} enabled side="bottom">
      {/* 題のリンクは、行の全体を覆う。印に乗せられるよう、その上に出す。リンクの中にあるので、押すと、題と同じく開く。 */}
      <span
        aria-hidden="true"
        className="relative z-10 mr-1.5 -ml-5 inline-block align-[-2px] text-muted-foreground"
      >
        <ListTreeIcon className="size-3.5" />
      </span>
    </QuietTooltip>
  );
}

// 題と、サブタスクの印と、理由。
function TitleCell({
  view,
  ids,
  weight,
  nested,
  link,
}: {
  view: RowView;
  ids: PartIds;
  weight: RowWeight;
  nested: boolean;
  link: RowLinkProps;
}) {
  const { parentTitle, reason } = view;
  const parentNote =
    parentTitle === undefined ? undefined : `「${parentTitle}」のサブタスク`;
  const marked = parentNote !== undefined;
  // 題のリンクを聞いた人が、開く前に、状態と理由と次にすることを聞けるように、説明に結ぶ。
  const describedBy = [
    ids.parent,
    ids.reason,
    ids.state,
    ids.action,
    link.describedBy,
  ]
    .filter((id) => id !== undefined)
    .join(" ");
  return (
    <div
      className={cn(
        "min-w-0 [grid-area:title] @max-xl:basis-full",
        nested && "@xl:pl-5",
      )}
    >
      {/* 元に戻した行と、⌥+↑↓ で動かした行へ、フォーカスを移す目印(use-delete-work-item.ts、use-work-item-order.ts)。 */}
      {/* 行の詳細から戻ったときは、この行がフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。 */}
      {/* リンクは行全体を覆うので、Chrome の URL のドラッグを止める(draggable={false})。 */}
      <Link
        {...view.link}
        data-work-item-link={view.itemIds.join(" ")}
        data-arrival-focus={view.itemIds.map((id) => `/items/${id}`).join(" ")}
        draggable={false}
        aria-describedby={describedBy === "" ? undefined : describedBy}
        onKeyDown={link.onKeyDown}
        className={cn(
          "line-clamp-2 text-row text-pretty outline-none after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 focus-visible:after:ring-inset",
          TITLE_WEIGHTS[weight],
          marked && BESIDE_MARK,
        )}
      >
        {parentNote !== undefined && <ChildMark note={parentNote} />}
        <WrappedText text={view.title} />
      </Link>
      {parentNote !== undefined && (
        <span id={ids.parent} hidden>
          {parentNote}
        </span>
      )}
      {/* 読み直しで理由が出入りしたら、高さごと動かす。 */}
      <BelowFieldReveal show={reason !== undefined}>
        <p
          id={ids.reason}
          className={cn(
            "pt-0.5 text-pretty text-muted-foreground",
            marked && BESIDE_MARK,
          )}
        >
          <WrappedText text={reason ?? ""} />
        </p>
      </BelowFieldReveal>
    </div>
  );
}

// プロダクトの印。欄は、名前がない行(未定)でも場所を取る。
function MarkCell({ product }: { product: ProductOption | undefined }) {
  return (
    <span className="flex w-[18px] [grid-area:mark]">
      {product !== undefined && (
        <>
          <ProductMark name={product.name} place="list" />
          <span className="sr-only">{product.name}</span>
        </>
      )}
    </span>
  );
}

// 状態か、親の進み具合と、これから来る開始日時。終わった親は、状態(中止)と進み具合の両方を出す。
function StateCell({
  view,
  id,
  progress,
}: {
  view: RowView;
  id: string | undefined;
  progress: ReactNode;
}) {
  const { state, starts, action } = view;
  if (state === undefined && starts === undefined && progress === undefined) {
    return null;
  }
  const ended = view.progress?.ended === true;
  return (
    <span
      // 進み具合は、開閉のボタンの名前が題を含むので、説明には、数だけの文(下)を結ぶ。
      id={view.progress === null ? id : undefined}
      className={cn(
        "flex min-w-0 items-center gap-2 [grid-row:state]",
        // 開始日時と、終わった親のサブタスクの数は長いので、次にすることがなければ、その欄まで使う。
        (starts !== undefined || ended) && action === undefined
          ? "[grid-column:state-start/action-end]"
          : "[grid-column:state]",
      )}
    >
      {state !== undefined && (progress === undefined || ended) && (
        <RowStateLabel state={state} />
      )}
      {progress}
      {view.progress !== null && (
        <span id={id} hidden>
          {progressNoteOf(view.progress, state)}
        </span>
      )}
      {starts !== undefined && (
        <span className="text-muted-foreground tabular-nums">{starts}</span>
      )}
    </span>
  );
}

// 行の高さ。サブタスクの行は、上の行に寄せて、同じ仕事だと分かるようにする。
function spacingOf(nested: boolean, weight: RowWeight): string {
  if (nested) return "py-1.5 @max-xl:pl-7";
  return weight === "quiet" ? "min-h-10 py-2" : "min-h-12 py-2.5";
}

// 行の1段。親の行と、その下に並ぶサブタスクの行が、同じ列を使う。
// サブタスクのプロダクトは、親の行が言うので、印を出さない。
function RowLine({
  view,
  products,
  showMark,
  weight,
  nested,
  quietPointer,
  link,
  progress,
}: {
  view: RowView;
  products: readonly ProductOption[];
  showMark: boolean;
  weight: RowWeight;
  nested: boolean;
  quietPointer: boolean;
  link: RowLinkProps;
  progress?: ReactNode;
}) {
  const ids = partIdsOf(useId(), view);
  return (
    <div
      className={cn(
        "relative px-3.5 text-row-note @xl:pr-3 @xl:pl-5",
        GRID,
        showMark ? WIDE_COLUMNS.marked : WIDE_COLUMNS.plain,
        spacingOf(nested, weight),
        !nested && TOP_CORNERS,
        !nested && progress === undefined && BOTTOM_CORNERS,
        // 押す先が行ごとに違うので、ポインターを乗せた色も、親とサブタスクで分ける。
        !quietPointer &&
          "transition-colors hover:bg-accent/60 active:bg-accent",
      )}
    >
      <TitleCell
        view={view}
        ids={ids}
        weight={weight}
        nested={nested}
        link={link}
      />
      <span className="text-muted-foreground tabular-nums [grid-area:number]">
        {workItemRef(view.number)}
      </span>
      {showMark && (
        <MarkCell
          product={
            nested
              ? undefined
              : products.find(({ id }) => id === view.productId)
          }
        />
      )}
      <StateCell view={view} id={ids.state} progress={progress} />
      {view.action !== undefined && (
        // 列より長い言葉は、左の余白へ伸ばす。右端の矢印の位置は変えない。
        <span className="flex min-w-0 justify-end [grid-area:action] @max-xl:ml-auto">
          <RowAction id={ids.action} action={view.action} />
        </span>
      )}
    </div>
  );
}

/**
 * 一覧と履歴の行の中身。親の行は、動いているサブタスクを下に並べ、進み具合を押すと、サブタスクのすべてに替える。
 *
 * 行の枠(`li`)と、出入りの動きと、並べ替えは、置く側が持つ。
 * `quietPointer` なら、ポインターを乗せたときと押したときの色を出さない。
 */
export function WorkRowContent({
  view,
  products,
  showMark,
  weight,
  quietPointer,
  link = {},
}: {
  view: RowView;
  products: readonly ProductOption[];
  showMark: boolean;
  weight: RowWeight;
  quietPointer: boolean;
  link?: RowLinkProps;
}) {
  const childrenId = useId();
  const [open, setOpen] = useState(false);
  const { progress, children, allChildren } = view;
  const shown = open ? allChildren : children;
  const shownIds = new Set(shown.map(({ id }) => id));
  // 開け閉めで、残る行は動かさず、増える行だけを伸ばす。並びは、いつもサブタスクの順にする。
  const lines = allChildren.length === 0 ? children : allChildren;
  return (
    <>
      <RowLine
        view={view}
        products={products}
        showMark={showMark}
        weight={weight}
        nested={false}
        quietPointer={quietPointer}
        link={link}
        {...(progress === null
          ? {}
          : {
              progress: (
                <ProgressToggle
                  progress={progress}
                  title={view.title}
                  open={open}
                  controls={childrenId}
                  onToggle={() => setOpen((value) => !value)}
                />
              ),
            })}
      />
      {progress !== null && (
        <ul id={childrenId} className={cn(shown.length > 0 && "pb-2")}>
          {lines.map((child) => (
            <li key={child.id}>
              <BelowFieldReveal show={shownIds.has(child.id)}>
                <RowLine
                  view={child}
                  products={products}
                  showMark={showMark}
                  weight={
                    progress.ended ||
                    child.state?.mark === "done" ||
                    child.state?.mark === "canceled"
                      ? "quiet"
                      : "plain"
                  }
                  nested
                  quietPointer={quietPointer}
                  link={{}}
                />
              </BelowFieldReveal>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
