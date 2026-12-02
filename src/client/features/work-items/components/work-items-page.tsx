import { Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useId, useRef } from "react";
import { Page } from "@/client/components/page";
import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import {
  KindLabel,
  StatusLabel,
} from "@/client/features/work-items/components/kind-status-label";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  EASE_OUT,
  MOTION_BUTTON_TRANSITION,
  SELECTION_SLIDE,
  tapMotion,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

const dateFormat = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium" });

const CROSSFADE = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.2, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } },
} as const;

function WorkItemRow({ item, rank }: { item: WorkItemSummary; rank: number }) {
  return (
    // 高さを動かして入るので、li は枠だけを持ち、並びは中の div に任せる。
    // タイトルのリンクの当たり判定(::after)は、li の relative を基準に、行全体へ広げる。
    // 行全体をリンクにすると、読み上げで行の中身がすべて連結されるため。
    // 位置だけを動かすので、行が増減しても文字は伸び縮みしない。
    <m.li
      layout="position"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      transition={{ duration: 0.3, ease: EASE_OUT, layout: SELECTION_SLIDE }}
      className="relative isolate overflow-hidden transition-colors not-first:before:pointer-events-none not-first:before:absolute not-first:before:inset-x-0 not-first:before:top-0 not-first:before:h-px not-first:before:bg-border hover:bg-accent/60 active:bg-accent"
    >
      {/* 入ったばかりの行だけ、淡い地が消えていく。最初からある行は、この動きを飛ばして透明で描かれる。 */}
      <m.span
        aria-hidden="true"
        initial={{ opacity: 1 }}
        animate={{ opacity: 0 }}
        transition={{ delay: 0.3, duration: 1.2, ease: EASE_OUT }}
        className="pointer-events-none absolute inset-0 -z-10 bg-primary/10 dark:bg-primary/20"
      />
      <div className="flex items-center gap-3 px-4 py-3 text-sm">
        {/* 順位は、リストの位置として読み上げられるので、目で見る分だけにする。 */}
        <span
          aria-hidden="true"
          className="w-5 shrink-0 text-right text-[13px] text-muted-foreground tabular-nums"
        >
          {rank}
        </span>
        {/* 広い幅では種別をタイトルの左に、狭い幅ではタイトルの下に出す。 */}
        {/* 出さない側は display: none なので、読み上げには片方だけが届く。 */}
        <span className="hidden w-16 shrink-0 text-[13px] text-muted-foreground @md:block">
          <KindLabel kind={item.kind} />
        </span>
        <div className="min-w-0 flex-1">
          {/* 元に戻した行へ、フォーカスを移す目印(use-delete-work-item.ts)。 */}
          <Link
            to="/items/$id"
            params={{ id: item.id }}
            data-work-item-link={item.id}
            className="line-clamp-2 font-medium text-pretty outline-none after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 focus-visible:after:ring-inset"
          >
            <Phrases text={item.title} />
          </Link>
          <p className="mt-0.5 text-[13px] text-muted-foreground @md:hidden">
            <KindLabel kind={item.kind} />
          </p>
        </div>
        <time
          dateTime={item.createdAt}
          className="hidden w-[5.5rem] shrink-0 text-right text-[13px] text-muted-foreground tabular-nums @md:block"
        >
          {dateFormat.format(new Date(item.createdAt))}
        </time>
      </div>
    </m.li>
  );
}

function TodoSection({
  items,
  animateFirstRows,
}: {
  items: readonly WorkItemSummary[];
  animateFirstRows: boolean;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="mt-9">
      <h2
        id={headingId}
        className="mb-2.5 flex items-center gap-2 text-[13px] font-semibold text-muted-foreground"
      >
        <StatusLabel status="todo" />
        <span className="rounded-full bg-muted px-2 py-px text-xs font-medium tabular-nums">
          {items.length}
          <span className="sr-only">件</span>
        </span>
      </h2>
      <ol className="overflow-hidden rounded-xl border border-border">
        {/* 最初からある行は動かさず、あとから入った行だけを動かす。 */}
        {/* 空の一覧に最初の行が入るときも、あとから入った行なので動かす。 */}
        <AnimatePresence initial={animateFirstRows}>
          {items.map((item, index) => (
            <WorkItemRow key={item.id} item={item} rank={index + 1} />
          ))}
        </AnimatePresence>
      </ol>
    </section>
  );
}

// 追加のボタンの名前も場所も、文に書かない。狭い幅ではアイコンだけになり、名前が見えなくなるため。
// 右上と同じボタンも、ここに重ねて置かない。
function EmptyState() {
  return (
    <div className="mt-9 rounded-xl border border-dashed border-border px-6 py-14 text-center">
      <p className="font-medium text-pretty">
        <Phrases text="作業項目はまだありません。" />
      </p>
      <p className="mt-1.5 text-sm text-pretty text-muted-foreground">
        <Phrases text="追加した項目は、ここに並びます。" />
      </p>
    </div>
  );
}

/**
 * 作業項目の一覧の画面(`/`)。
 *
 * 区切りは「人の出番の順」に上から並べる。今あるのは「待機中」だけで、項目がない区切りは出さない。
 * `items` は並び順の一覧。
 */
export function WorkItemsPage({
  items,
}: {
  items: readonly WorkItemSummary[];
}) {
  const { setOpen } = useAddWorkItemDialog();
  const reduceMotion = usePrefersReducedMotion();
  // この画面で、一覧が空だったことがあるか。あれば、一覧が空から入れ替わって現れる行を動かす。
  // 描画の最中は読むだけにする。入れ替わりの待ちの間に再描画されても、値が戻らないようにするため。
  const hasBeenEmpty = useRef(items.length === 0);
  useEffect(() => {
    if (items.length === 0) hasBeenEmpty.current = true;
  }, [items.length]);

  return (
    <Page
      title="作業項目"
      description="待機中の項目は、上にあるものから順に進みます。"
      actions={
        // 狭い幅では、アイコンだけにする。説明文が狭い幅に押し込まれて、半端な位置で折れるのを避けるため。
        // 名前は sr-only の文字で保ち、aria-label は重ねない。
        <Button
          asChild
          className={cn(
            "@max-md:size-9 @max-md:has-[>svg]:px-0",
            MOTION_BUTTON_TRANSITION,
          )}
        >
          <m.button
            type="button"
            onClick={() => setOpen(true)}
            {...tapMotion(reduceMotion)}
          >
            <PlusIcon />
            <span className="@max-md:sr-only">項目を追加</span>
          </m.button>
        </Button>
      }
    >
      {/* 空の表示と一覧は大きさが違うので、伸び縮みさせず、不透明度で入れ替える。 */}
      <AnimatePresence initial={false} mode="wait">
        {items.length === 0 ? (
          <m.div key="empty" {...CROSSFADE}>
            <EmptyState />
          </m.div>
        ) : (
          <m.div key="list" {...CROSSFADE}>
            <TodoSection
              items={items}
              animateFirstRows={hasBeenEmpty.current}
            />
          </m.div>
        )}
      </AnimatePresence>
    </Page>
  );
}
