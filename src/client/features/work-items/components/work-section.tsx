import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  HandIcon,
  LoaderCircleIcon,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { Reorder } from "motion/react-m";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { BelowFieldReveal } from "@/client/components/form-feedback";
import { LIST_BOX, ListSectionHeading } from "@/client/components/list-section";
import { WrappedText } from "@/client/components/wrapped-text";
import {
  PlainList,
  type RowShared,
  TodoRow,
} from "@/client/features/work-items/components/work-row";
import type { WorkItemOrder } from "@/client/features/work-items/hooks/use-work-item-order";
import {
  LIST_SECTION_LABELS,
  type ListSectionId,
} from "@/client/features/work-items/lib/list-sections";
import { HEIGHT_PRESENCE } from "@/client/features/work-items/lib/row-presence";
import type { RowView } from "@/client/features/work-items/lib/row-view";
import { ROW_PRESENCE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

const ICONS = {
  turn: CircleAlertIcon,
  live: LoaderCircleIcon,
  todo: CircleDashedIcon,
  held: HandIcon,
  recent: CircleCheckIcon,
} as const satisfies Record<ListSectionId, LucideIcon>;

const WEIGHTS = {
  turn: "call",
  live: "plain",
  todo: "plain",
  held: "plain",
  recent: "quiet",
} as const;

/**
 * 一覧の1つの区切り。見出しと、行の並びからなる。
 *
 * 出入りは高さで動かす。区切りの上の隙間も、区切りの側に持たせて一緒に畳む。
 * `folds` なら、見出しだけを出し、押すと行を開く。開いたかは、画面にいる間だけ覚える。
 * `aside` は、見出しの行の右端に置くもの。`note` は、見出しの横に添える、いつもと違うことの文である。
 */
export function WorkSection({
  id,
  views,
  shared,
  order,
  enteredLate,
  reduceMotion,
  hintId,
  note,
  aside,
  folds = false,
}: {
  id: ListSectionId;
  views: readonly RowView[];
  shared: RowShared;
  order: WorkItemOrder;
  enteredLate: boolean;
  reduceMotion: boolean;
  hintId: string;
  note: string | undefined;
  aside?: ReactNode;
  folds?: boolean;
}) {
  const headingId = useId();
  const bodyId = useId();
  const listRef = useRef<HTMLOListElement>(null);
  const [open, setOpen] = useState(!folds);
  // 区切りごと後から入ったか。入った時点で決め、その後は変えない。
  const [late] = useState(enteredLate);
  // 区切りの最初の描画を終えたか。
  const rendered = useRef(false);
  useEffect(() => {
    rendered.current = true;
  }, []);
  // 行を伸ばすかは、行ごとに、行が入った描画で決める(`initial` は入ったときにだけ読まれる)。
  // 後から入った区切りと同じ描画で入った行は、区切りが伸びるので、行は伸ばさず、淡い地だけを出す。
  // 区切りが入った後に足された行は、区切りの中で伸びて入る。
  const growRows = !late || rendered.current;
  const rows =
    id === "todo" ? (
      <Reorder.Group
        as="ol"
        axis="y"
        ref={listRef}
        values={[...order.reorderableIds]}
        onReorder={order.reorder}
        onPointerDownCapture={order.clickGuard.onPointerDownCapture}
        onClickCapture={order.clickGuard.onClickCapture}
        // つかんだ行の影を切らないよう、箱は切らない。行の地の角は、地の層が丸める(`TODO_ROW_CORNERS`)。
        className={LIST_BOX}
      >
        {/* 画面を開いたときからある行は動かさず、あとから入った行だけを動かす。 */}
        {/* 後から入った区切りの行は、最初の行も、あとから入った行である。 */}
        <AnimatePresence initial={late}>
          {views.map((view) => (
            <TodoRow
              key={view.id}
              view={view}
              movable={order.reorderableIds.includes(view.id)}
              shared={shared}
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
        views={views}
        shared={shared}
        weight={WEIGHTS[id]}
        animateFirstRows={late}
        growIn={growRows}
      />
    );
  return (
    <m.section
      aria-labelledby={headingId}
      {...HEIGHT_PRESENCE}
      transition={ROW_PRESENCE}
      // 高さを動かす間、はみ出しを切る。つかんだ行の影は切らないよう、つかんでから、置いた行が収まって影が消えるまでは切らない。
      className={cn(!shared.reordering && "overflow-clip")}
    >
      <div className="pt-7">
        <ListSectionHeading
          id={headingId}
          icon={ICONS[id]}
          label={LIST_SECTION_LABELS[id]}
          // アクセント色は、人が動く要対応にだけ付ける。
          accent={id === "turn"}
          // 最近終了したものは、いつも新しい分だけを並べるので、数を言わない。
          count={id === "recent" ? undefined : views.length}
          fold={
            folds
              ? { open, bodyId, onToggle: () => setOpen((value) => !value) }
              : undefined
          }
        >
          {note !== undefined && (
            <p className="min-w-0 text-row-note text-muted-foreground">
              <WrappedText text={note} />
            </p>
          )}
          {aside}
        </ListSectionHeading>
        {folds ? (
          <div id={bodyId}>
            <BelowFieldReveal show={open}>{rows}</BelowFieldReveal>
          </div>
        ) : (
          rows
        )}
      </div>
    </m.section>
  );
}
