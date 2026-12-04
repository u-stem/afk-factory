import { CheckIcon, CircleXIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useRef } from "react";

import { Phrases } from "@/client/components/phrases";
import { RunResultIcon } from "@/client/features/work-items/components/kind-status-label";
import type {
  StageProgress,
  StageState,
  StageView,
} from "@/client/features/work-items/lib/run-stages";
import { useFitsWidth } from "@/client/hooks/use-fits-width";
import { HEIGHT_REVEAL, SELECTION_FADE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 段階の印。どの状態の印も、同じ 18px の箱の中央に置く。
function StageMark({ state }: { state: StageState }) {
  return (
    <span aria-hidden="true" className="grid size-[18px] place-items-center">
      {state === "done" && (
        <span className="grid size-[18px] place-items-center rounded-full bg-foreground text-background">
          <CheckIcon className="size-[11px]" strokeWidth={3.5} />
        </span>
      )}
      {state === "current" && (
        <RunResultIcon result="running" className="size-[18px]" />
      )}
      {state === "failed" && <CircleXIcon className="size-[18px]" />}
      {state === "upcoming" && (
        <span className="size-3.5 rounded-full border-[1.5px] border-muted-foreground/50" />
      )}
    </span>
  );
}

// 前の段階から、この段階の印へつなぐ線。この段階まで進んでいれば、線を塗る。
// 名前の並びでは、線の幅を、詰められるだけ詰めてから縮める(`w-24` から `min-w-3` まで)。段階が少ないときに、列いっぱいに広がらないため。
function StageConnector({
  reached,
  compact,
}: {
  reached: boolean;
  compact: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative mx-0.5 mt-2 h-0.5 min-w-3 shrink overflow-hidden rounded-full bg-border",
        compact ? "w-7" : "w-24",
      )}
    >
      <span
        className={cn(
          "absolute inset-0 origin-left bg-foreground",
          !reached && "scale-x-0",
        )}
      />
    </span>
  );
}

// 読み上げで、各段階の状態を伝える。目では印で見分ける。
function stateText(state: StageState): string | undefined {
  if (state === "done") return "済み";
  if (state === "failed") return "ここで失敗";
  return undefined;
}

// 段階の並び。`compact` では、名前を読み上げだけに残し、印と短い線だけを並べる。
// `measure` は、名前の並びが収まる幅を測るための写しで、線を一番短くして並べる。
function StageRow({
  stages,
  compact,
  measure = false,
}: {
  stages: readonly StageView[];
  compact: boolean;
  measure?: boolean;
}) {
  return (
    <ol className="flex items-start">
      {stages.map((stage, index) => {
        const text = stateText(stage.state);
        const named = stage.state === "current" || stage.state === "failed";
        return (
          <li
            key={stage.id}
            aria-current={named ? "step" : undefined}
            // 線を縮められるよう、項目の最小の幅を外す(既定では、線の幅 w-24 を下回れない)。
            className={cn(
              "flex items-start",
              index === 0 ? "shrink-0" : "min-w-0",
            )}
          >
            {index > 0 &&
              (measure ? (
                <span className="mx-0.5 w-3 shrink-0" />
              ) : (
                <StageConnector
                  reached={stage.state !== "upcoming"}
                  compact={compact}
                />
              ))}
            <span
              className={cn(
                "flex shrink-0 flex-col items-center gap-1.5",
                compact ? "min-w-[18px]" : "min-w-11",
              )}
            >
              <StageMark state={stage.state} />
              <span
                className={cn(
                  "text-xs leading-4 whitespace-nowrap",
                  compact && "sr-only",
                  named
                    ? "font-semibold text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {stage.label}
                {text !== undefined && (
                  <span className="sr-only">（{text}）</span>
                )}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * 示す段階の名前と位置(`検証 3/4`)、直しの回数(`直し 1/2`)を、文で出す。
 *
 * 詳細の属性の「段階」と、狭いときの段階の並びの下に置く。
 * 段階が替わったら、前の文を一度に置き換え、新しい文がその場で現れる。
 * 直しの回数の行は、高さごと出し入れする。下のものを飛ばさずに押し下げるため。
 *
 * @param showName false なら、名前と位置の行を出さず、直しの回数の行だけを出す。名前が並びに見えているときに使う。
 */
export function StageSummary({
  progress,
  showName,
}: {
  progress: StageProgress;
  showName: boolean;
}) {
  const { label, position, fixNote } = progress;
  return (
    <div>
      {showName && (
        // 1行目は、置く場所のラベルと中央をそろえるため、最小の高さを持つ。
        <p className="flex min-h-7 items-center">
          {/* 段階が替わったら、前の文を一度に置き換え、新しい文がその場で現れる(key が文)。 */}
          {/* 最初の描画では、外の AnimatePresence の initial={false}(属性の行、回の中身)で、現れる動きを飛ばす。読み直しでは key が同じなので動かない。 */}
          <m.span
            key={`${label} ${position ?? ""}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={SELECTION_FADE}
          >
            {label}
            {position !== undefined && (
              <span className="ml-1.5 text-muted-foreground tabular-nums">
                {position}
              </span>
            )}
          </m.span>
        </p>
      )}
      <AnimatePresence initial={false}>
        {fixNote !== undefined && (
          <m.div
            key="fix-note"
            className="overflow-clip"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={HEIGHT_REVEAL}
          >
            {/* 回数が替わったら、前の文を一度に置き換え、新しい文がその場で現れる(key が文)。 */}
            <m.p
              key={fixNote}
              className="text-muted-foreground tabular-nums"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={SELECTION_FADE}
            >
              <Phrases text={fixNote} />
            </m.p>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * 実行の段階の並び。段階ごとに、印を上に、名前をその下に置き、段階の間を線でつなぐ。
 *
 * 並びは `progress.stages` のデータから描く。段階の数は決め打ちしない。
 * 名前の並びが置き場の幅に収まらないとき(狭い幅や、段階が多いとき)は、名前を出さずに印と短い線だけを並べ、
 * その下に、示す段階の名前と位置(`検証 3/4`)を1行で出す。
 * 縦の並びにはしない。実行のタブの回の並びの中に置くので、縦の線が二重になるため。
 * どちらの形にするかは、段階の数ではなく、名前の並びの幅を測って決める(`useFitsWidth`)。
 */
export function RunProgress({ progress }: { progress: StageProgress }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const fits = useFitsWidth(containerRef, measureRef);
  return (
    <div>
      <div ref={containerRef} className="relative">
        {/* 名前の並びが収まる幅を測るための写し。見えず、読み上げにも出さない。 */}
        <div
          ref={measureRef}
          aria-hidden="true"
          className="pointer-events-none invisible absolute top-0 left-0 w-max"
        >
          <StageRow stages={progress.stages} compact={false} measure />
        </div>
        <StageRow stages={progress.stages} compact={!fits} />
      </div>
      <div className="text-[13px]">
        <StageSummary progress={progress} showName={!fits} />
      </div>
    </div>
  );
}
