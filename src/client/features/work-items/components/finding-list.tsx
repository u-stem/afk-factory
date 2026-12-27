import { ChevronRightIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type ReactNode, useId } from "react";

import { PathText } from "@/client/components/path-text";
import { FINDING_FIX_ICONS } from "@/client/features/work-items/components/finding-fix-icon";
import {
  SHOWN_FIX_LABELS,
  type ShownFixStatus,
  splitLocation,
} from "@/client/features/work-items/lib/finding-list";
import { HEIGHT_REVEAL, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import type { ReviewFinding } from "@/shared/api-types";
import {
  REVIEW_FINDING_DEPTH_TEXT,
  REVIEW_FINDING_LABEL_TEXT,
} from "@/shared/review-report-text";

/** 指摘の一覧の1件。 */
export type FindingItem = {
  readonly key: string;
  readonly title: string;
  readonly label: ReviewFinding["label"];
  /** `must` の指摘を、どこまで確かめたか。記録がなければ null。 */
  readonly depth: ReviewFinding["depth"];
  /** `ファイル:行`。ファイルに結ばない指摘は null。 */
  readonly location: string | null;
  /** 直し方の状態。言えなければ null。 */
  readonly status: ShownFixStatus | null;
  /** 閉じた行でも見せる知らせ。GitHub への返信を止めたことなど。 */
  readonly alerts: readonly string[];
  /** 押して開く中身。開く先がなければ null で、行は押せない。 */
  readonly body: ReactNode;
};

// 状態のアイコン。修正済みは、控えめな色にする。ほかの状態だけが濃く残り、目がそこへ行くため。
// 状態を言えない指摘には、段階の並びの、まだの段階と同じ輪を置き、題の位置をそろえる。
function StatusMark({ status }: { status: ShownFixStatus | null }) {
  if (status === null) {
    return (
      <span className="grid size-4 place-items-center">
        <span className="size-3.5 rounded-full border-[1.5px] border-muted-foreground/50" />
      </span>
    );
  }
  const Icon = FINDING_FIX_ICONS[status];
  return (
    <Icon
      className={cn("size-4", status === "fixed" && "text-muted-foreground")}
    />
  );
}

// 指摘の場所。閉じた行では、フォルダの側だけを省き、ファイルの名前と行を残す。
// ファイルの名前だけでも入らないほど狭いときは、名前の終わりを省く。行は、いつも残す。
// 開いた行では、省かずに折り返す。全体を読めるようにするため。
function Place({ location, open }: { location: string; open: boolean }) {
  if (open) return <PathText text={location} />;
  const { folder, file, line } = splitLocation(location);
  // 読み上げは、分けた3つではなく、場所の全体を1つの文字として読む。
  return (
    <>
      <span className="sr-only">{location}</span>
      {folder !== "" && (
        // 2文字は、頭の1文字と「…」の幅。これより狭いと「…」が消えて、名前とつながって読める。
        <span aria-hidden="true" className="min-w-[2ch] truncate">
          {folder}
        </span>
      )}
      {/* 縮まない箱にして、フォルダだけを縮ませる。縮む割合の差で分けると、端数の分だけ名前も縮み、名前に「…」が付く。 */}
      <span
        aria-hidden="true"
        className={cn(
          "flex shrink-0",
          folder === "" ? "max-w-full" : "max-w-[calc(100%-2ch)]",
        )}
      >
        <span className="truncate">{file}</span>
        <span className="shrink-0">{line}</span>
      </span>
    </>
  );
}

// 題の下の行の、1つの項目。頭に、項目の間の点を置く。読み上げでは「、」にする(`MetaItem` と同じ)。
function MetaPart({
  first = false,
  grow = false,
  children,
}: {
  first?: boolean;
  /** 残りの幅をすべて使うか。残りが場所の頭と行を読める幅(20文字)より狭ければ、次の行に送る。 */
  grow?: boolean;
  children: ReactNode;
}) {
  return (
    <span className={cn("flex min-w-0", grow && "grow basis-[20ch]")}>
      <span aria-hidden="true" className="w-4 shrink-0 text-center">
        ·
      </span>
      {!first && <span className="sr-only">、</span>}
      {children}
    </span>
  );
}

const STRONG = "font-medium text-foreground";

// 題の下の行。重さ、確かめた深さ、直し方の状態、場所を、点で区切って並べる。
// 点は、どの項目の頭にも置き、行の頭の点は、枠の外へ出して隠す。折り返した行の頭や終わりに、点だけが残らないようにするため。
// 状態の文字を見せるかは、`says` が決める(`FindingList`)。
// 見せないときも、読み上げには残す。アイコンは、読み上げに出ないため。
function FindingMeta({
  item,
  whole,
  open,
  says,
}: {
  item: FindingItem;
  whole: string;
  open: boolean;
  says: boolean;
}) {
  const { label, depth, status, location } = item;
  return (
    <span className="mt-0.5 block overflow-x-clip text-xs/[18px] text-muted-foreground">
      <span className="-ml-4 flex flex-wrap">
        <MetaPart first>
          <span className={cn(label === "must" && STRONG)}>
            {REVIEW_FINDING_LABEL_TEXT[label]}
          </span>
        </MetaPart>
        {depth !== null && (
          <MetaPart>{REVIEW_FINDING_DEPTH_TEXT[depth]}</MetaPart>
        )}
        {status !== null &&
          (says ? (
            <MetaPart>
              <span className={STRONG}>{SHOWN_FIX_LABELS[status]}</span>
            </MetaPart>
          ) : (
            <span className="sr-only">、{SHOWN_FIX_LABELS[status]}</span>
          ))}
        <MetaPart grow={location !== null && !open}>
          {location === null ? (
            whole
          ) : (
            <span className={cn("min-w-0 font-mono", !open && "flex grow")}>
              <Place location={location} open={open} />
            </span>
          )}
        </MetaPart>
      </span>
    </span>
  );
}

// 指摘1件の行。行のどこを押しても開閉する。開く先がない行は、押せない行として、文字だけを出す。
// 題は、回の見出し(14px の semibold)より目立たないよう、同じ大きさのふつうの太さにする。
// フォーカスの輪は、行の内側に描く(`ring-inset`)。一覧の枠に切られないため。
function FindingRow({
  item,
  whole,
  marked,
  says,
  open,
  onToggle,
}: {
  item: FindingItem;
  whole: string;
  /** 状態のアイコンの列を置くか。 */
  marked: boolean;
  /** 状態を、文字でも見せるか。 */
  says: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const bodyId = useId();
  const expandable = item.body !== null;
  const heading = (
    <>
      {marked && (
        <span aria-hidden="true" className="mt-0.5 shrink-0">
          <StatusMark status={item.status} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-sm/5 text-pretty wrap-anywhere">
          {item.title}
        </span>
        {/* 押せない行の場所は、開いて全体を読むことができないので、省かない。 */}
        <FindingMeta
          item={item}
          whole={whole}
          open={open || !expandable}
          says={says}
        />
        {item.alerts.map((alert) => (
          <span
            key={alert}
            className="mt-0.5 block text-xs/[18px] text-pretty wrap-anywhere text-foreground"
          >
            {alert}
          </span>
        ))}
      </span>
    </>
  );
  const layout = "flex w-full items-start gap-2.5 px-3 py-2.5 text-left";
  if (!expandable) return <h3 className={layout}>{heading}</h3>;
  return (
    <>
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className={cn(
            layout,
            // 一覧の角の丸みに、輪を切られないよう、端の行の角を、枠の内側に合わせて丸める。
            "group-first/row:rounded-t-[calc(var(--radius-lg)-1px)]",
            !open && "group-last/row:rounded-b-[calc(var(--radius-lg)-1px)]",
            "transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent",
          )}
        >
          {heading}
          {/* 開くと下を向く。動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。 */}
          <m.span
            aria-hidden="true"
            className="mt-0.5 inline-flex shrink-0 text-muted-foreground"
            initial={false}
            animate={{ rotate: open ? 90 : 0 }}
            transition={SIDEBAR_LABEL_TRANSITION}
          >
            <ChevronRightIcon className="size-4" />
          </m.span>
        </button>
      </h3>
      {/* `aria-controls` の先は、閉じている間も残す。 */}
      <div id={bodyId}>
        <AnimatePresence initial={false}>
          {open && (
            <m.div
              key="body"
              className="overflow-clip"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={HEIGHT_REVEAL}
            >
              {/* 本文の左端を、題の左端にそろえる(アイコンの 16px と、間の 10px)。 */}
              <div
                className={cn(
                  "pt-0.5 pr-3 pb-3",
                  marked ? "pl-[38px]" : "pl-3",
                )}
              >
                {item.body}
              </div>
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}

/**
 * 実行の回の中に出す、レビューの指摘の一覧。細い枠の中に、1件ずつの行を、区切り線で並べる。
 *
 * 修正の実行に頼んだ指摘(`RequestFindings`)と、PR 前のレビューの指摘(`PrePrReviewRow`)が使う。
 * 指摘を読むのが主役の「レビュー結果」のタブは、字の大きい別の行(`CompactFinding`)を使う。
 * 状態のアイコンの列は、どれか1つでも状態を言えるときだけ置く。
 * 状態の文字は、修正済みでない行にだけ見せる。どの行も同じ状態で、見出しがそれを言うときは、見せない。
 * 開閉の状態は、呼ぶ側が持つ。
 *
 * @param items 指摘。1件以上。
 * @param whole ファイルに結ばない指摘の、場所の言葉(「PR 全体」か「変更全体」)。
 * @param summed 一覧の見出しが、状態のまとめを言うか。
 * @param opened 開いている指摘の、`key`。
 * @param onToggle 指摘の行を押したときに、その `key` を渡して呼ぶ。
 */
export function FindingList({
  items,
  whole,
  summed,
  opened,
  onToggle,
}: {
  items: readonly FindingItem[];
  whole: string;
  summed: boolean;
  opened: ReadonlySet<string>;
  onToggle: (key: string) => void;
}) {
  const statuses = new Set(items.map(({ status }) => status));
  return (
    <ol className="overflow-clip rounded-lg border border-border">
      {items.map((item) => (
        <li
          key={item.key}
          className="group/row border-t border-border first:border-t-0"
        >
          <FindingRow
            item={item}
            whole={whole}
            marked={!(statuses.size === 1 && statuses.has(null))}
            says={item.status !== "fixed" && !(summed && statuses.size === 1)}
            open={opened.has(item.key)}
            onToggle={() => onToggle(item.key)}
          />
        </li>
      ))}
    </ol>
  );
}
