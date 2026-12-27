import { Link, type LinkOptions, useRouter } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useEffect, useId, useRef } from "react";

import type { RowShared } from "@/client/features/work-items/components/work-row";
import { WorkSection } from "@/client/features/work-items/components/work-section";
import type { WorkItemOrder } from "@/client/features/work-items/hooks/use-work-item-order";
import type {
  ListSection,
  ListSectionId,
} from "@/client/features/work-items/lib/list-sections";
import { reorderHint } from "@/client/features/work-items/lib/reorder";
import { isApplePlatform } from "@/client/lib/shortcut";

// 上から並べる順。
const ORDER = [
  "turn",
  "live",
  "todo",
  "held",
  "recent",
] as const satisfies readonly ListSectionId[];

/**
 * 一覧の区切りの並び。行のない区切りは出さない(`listSectionsOf`)。
 *
 * `history` は、最近終了したものの見出しの右に置く、履歴への行き先である。
 */
export function WorkSectionList({
  sections,
  order,
  shared,
  history,
  animateFirstRows,
  reduceMotion,
}: {
  sections: readonly ListSection[];
  order: WorkItemOrder;
  shared: RowShared;
  history: LinkOptions;
  animateFirstRows: boolean;
  reduceMotion: boolean;
}) {
  const router = useRouter();
  const hintId = useId();
  // 最初の描画を終えたか。終えた後に現れた区切りは、後から入った区切りとして動かす。
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);
  const byId = new Map(sections.map((section) => [section.id, section]));
  return (
    <>
      {/* 最初からある区切りは動かさない。後から入った区切りと、空になった区切りだけを動かす。 */}
      {/* 区切りごとに出入りの枠を置き、入る区切りも消えていく区切りも、並びの中の自分の場所で動かす。 */}
      {ORDER.map((id) => {
        const section = byId.get(id);
        return (
          <AnimatePresence key={id} initial={false}>
            {section !== undefined && (
              <WorkSection
                key={id}
                id={id}
                views={section.views}
                shared={shared}
                order={order}
                animateFirstRows={animateFirstRows}
                enteredLate={mounted.current}
                reduceMotion={reduceMotion}
                hintId={hintId}
                note={section.note}
                folds={id === "held"}
                aside={
                  id === "recent" ? (
                    <Link
                      {...history}
                      // 履歴から戻ったときは、このリンクがフォーカスを受ける(use-focus-on-navigation.ts)。
                      data-arrival-focus={
                        router.buildLocation(history).pathname
                      }
                      className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-sm text-[12.5px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      履歴を見る
                      <ChevronRightIcon
                        aria-hidden="true"
                        className="size-3.5"
                      />
                    </Link>
                  ) : undefined
                }
              />
            )}
          </AnimatePresence>
        );
      })}
      {/* 着手待ちの行のリンクに結び付ける、並べ替えの操作の説明。目には見せない。 */}
      {/* 着手待ちの区切りが出入りしても残るよう、区切りの外に置く。 */}
      <p id={hintId} hidden>
        {reorderHint(isApplePlatform(navigator.userAgent))}
      </p>
      <p aria-live="polite" className="sr-only">
        {order.announcement}
      </p>
    </>
  );
}
