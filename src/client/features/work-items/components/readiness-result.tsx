import { AnimatePresence } from "motion/react";
import type { RefObject } from "react";

import { HeightReveal } from "@/client/components/height-reveal";
import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import { ReadinessBody } from "@/client/features/work-items/components/readiness-body";
import {
  readinessMetaText,
  type ReadinessView,
} from "@/client/features/work-items/lib/readiness-check";

// 領域の中身を入れ替える鍵。確かめるたびに、前の表示を一度に置き換える。
function swapKeyOf(view: Exclude<ReadinessView, { phase: "idle" }>): string {
  return view.phase === "done" ? `done-${view.key}` : view.phase;
}

// 結果の下に添える、小さな1行。入力を変えた後は、変える前の結果だと伝える。
// 文は、入力を変えた前と後で入れ替える(不透明度で)。行を足し引きしないので、高さも色も飛ばない。
function MetaLine({
  stale,
  basis,
  gap,
}: {
  stale: boolean;
  /** 上の間隔。文の直下は狭く、並びや段落の後は広く取る。 */
  gap: "tight" | "loose";
  /** 変えていないときに添える文。なければ、変えたときだけ行を出す。 */
  basis: string | undefined;
}) {
  const text = readinessMetaText(stale, basis);
  if (text === undefined) return null;
  return (
    <StateSwap
      swapKey={stale ? "stale" : "fresh"}
      as="p"
      className={`${gap === "tight" ? "mt-0.5" : "mt-2"} text-xs text-muted-foreground text-pretty`}
    >
      <Phrases text={text} />
    </StateSwap>
  );
}

/**
 * 足す前の確かめの結果の領域。追加と編集のダイアログの、本文の終わりに置く。
 *
 * 確かめる前は、何も描かない。読み上げに伝える領域(`aria-live="polite"`)は、確かめる前から置いておく。
 * 結果が出入りするときと、高さが変わるときは、高さごと動かす(`HeightReveal`)。結果が替わるときは、前の表示を一度に置き換える(`StateSwap`)。
 * 領域との隙間は、動く箱の中に持たせる。外に持たせると、何もないときにも隙間が残り、保存の前の余白が増える。
 *
 * @param regionRef 領域の要素に付ける ref。結果が出たとき、見える所まで運ぶために使う(`useReadinessCheck`)。
 * @param view 領域に出す状態。
 * @param stale 結果が、入力を変える前のものか。変えても結果は残し、そう添える。
 */
export function ReadinessResult({
  regionRef,
  view,
  stale,
}: {
  regionRef: RefObject<HTMLDivElement | null>;
  view: ReadinessView;
  stale: boolean;
}) {
  return (
    <div
      ref={regionRef}
      data-slot="readiness-result"
      // 運ばれたとき、箱の下が、フッターの縁にくっつかないようにする。
      className="scroll-mb-4"
      aria-live="polite"
    >
      <AnimatePresence initial={false}>
        {view.phase !== "idle" && (
          <HeightReveal key="readiness">
            <div className="pt-6">
              <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-[13px]">
                <StateSwap swapKey={swapKeyOf(view)}>
                  <ReadinessBody
                    view={view}
                    renderMeta={(basis, gap) => (
                      <MetaLine stale={stale} basis={basis} gap={gap} />
                    )}
                  />
                </StateSwap>
              </div>
            </div>
          </HeightReveal>
        )}
      </AnimatePresence>
    </div>
  );
}
