import { AnimatePresence, m } from "motion/react";
import { Reorder } from "motion/react-m";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { Phrases } from "@/client/components/phrases";
import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import { SectionLabel } from "@/client/features/work-items/components/kind-status-label";
import {
  PlainList,
  type RowShared,
  TodoRow,
} from "@/client/features/work-items/components/work-item-row";
import type { WorkItemOrder } from "@/client/features/work-items/hooks/use-work-item-order";
import { HEIGHT_PRESENCE } from "@/client/features/work-items/lib/row-presence";
import { SECTION_LABELS } from "@/client/features/work-items/lib/run-labels";
import { ROW_PRESENCE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import {
  abnormalSectionNote,
  type SectionFactory,
  type SectionId,
} from "@/shared/work-item-sections";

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

export function Section({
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
