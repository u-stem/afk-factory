import { CheckIcon, CircleXIcon, MinusIcon } from "lucide-react";
import { AnimatePresence, m, type Transition } from "motion/react";
import { useRef } from "react";

import { WrappedText } from "@/client/components/wrapped-text";
import { StatusIcon } from "@/client/features/work-items/components/kind-status-label";
import type {
  StageProgress,
  StageState,
  StageView,
} from "@/client/features/work-items/lib/run-stages";
import { useFitsWidth } from "@/client/hooks/use-fits-width";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  CHECK_SPRING,
  EASE_OUT,
  HEIGHT_REVEAL,
  SELECTION_FADE,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 線が左から右へ塗られる動き。
const FILL: Transition = { duration: 0.32, ease: EASE_OUT };

// 印が替わるまでの待ち(秒)。線の塗りが印に届いてから替える。
const MARK_DELAY = 0.28;

// 段階の印。どの状態の印も、同じ 18px の箱の中央に重ねて置き、状態が変わったら入れ替える。
// 最初の描画と読み直しでは、今の状態から始め、動かさない(initial={false})。
// 印は、線の塗りが届いてから替える(MARK_DELAY)。動きを減らす設定では、待たずに替える。
function StageMark({
  state,
  reduceMotion,
}: {
  state: StageState;
  reduceMotion: boolean;
}) {
  const fade = { ...SELECTION_FADE, delay: reduceMotion ? 0 : MARK_DELAY };
  const done = state === "done";
  return (
    <span
      aria-hidden="true"
      className="relative grid size-[18px] place-items-center"
    >
      <m.span
        className="absolute size-3.5 rounded-full border-[1.5px] border-muted-foreground/50"
        initial={false}
        animate={{ opacity: state === "upcoming" ? 1 : 0 }}
        transition={fade}
      />
      {/* 終えた段階は、塗った丸とチェックが弾んで現れる。動きを減らす設定では、大きさを変えず、不透明度だけで現れる。 */}
      <m.span
        className="absolute inset-0 grid place-items-center rounded-full bg-foreground text-background"
        initial={false}
        animate={
          done
            ? { scale: 1, opacity: 1 }
            : { scale: reduceMotion ? 1 : 0.4, opacity: 0 }
        }
        transition={{
          default: { ...CHECK_SPRING, delay: fade.delay },
          opacity: fade,
        }}
      >
        <CheckIcon className="size-[11px]" strokeWidth={3.5} />
      </m.span>
      {/* 今の段階と、止まった段階の印は、不透明度で出入りする。消えた印(回るアイコン)は、描き続けない。 */}
      <AnimatePresence initial={false}>
        {state === "current" && (
          <m.span
            key="current"
            className="absolute inset-0 grid place-items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
          >
            {/* 回るのは、段階の並びの今の段階だけ。動きを減らす設定では回さない(index.css)。 */}
            <StatusIcon
              status="running"
              className="size-[18px] animate-[spin_2.4s_linear_infinite]"
            />
          </m.span>
        )}
        {state === "failed" && (
          <m.span
            key="failed"
            className="absolute inset-0 grid place-items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
          >
            <CircleXIcon className="size-[18px]" />
          </m.span>
        )}
        {state === "stopped" && (
          <m.span
            key="stopped"
            className="absolute inset-0 grid place-items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
          >
            {/* 入力待ちの状態と同じ問いのアイコン。失敗の × にしないのは、止まりは質問で、事故ではないため。 */}
            <StatusIcon status="awaiting_input" className="size-[18px]" />
          </m.span>
        )}
        {state === "ended" && (
          <m.span
            key="ended"
            className="absolute inset-0 grid place-items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
          >
            {/* 検証で通らなかった作業の、実装の段階。塗らない丸の中に短い横線を置く。塗ったチェックの成功とも、× の失敗とも見分ける。 */}
            <span className="grid size-3.5 place-items-center rounded-full border-[1.5px] border-muted-foreground text-muted-foreground">
              <MinusIcon className="size-2.5" strokeWidth={3.5} />
            </span>
          </m.span>
        )}
        {state === "paused" && (
          <m.span
            key="paused"
            className="absolute inset-0 grid place-items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
          >
            <StatusIcon status="paused" className="size-[18px]" />
          </m.span>
        )}
        {state === "confirming" && (
          <m.span
            key="confirming"
            className="absolute inset-0 grid place-items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
          >
            <StatusIcon status="in_review" className="size-[18px]" />
          </m.span>
        )}
        {state === "canceled" && (
          <m.span
            key="canceled"
            className="absolute inset-0 grid place-items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
          >
            <StatusIcon status="canceled" className="size-[18px]" />
          </m.span>
        )}
      </AnimatePresence>
    </span>
  );
}

// 前の段階から、この段階の印へつなぐ線。この段階まで進んだら、左から右へ塗る(scaleX)。
// 幅は、並びの格子の線の列が決める(`stageColumns`)。動きを減らす設定では、すぐ塗る(MotionConfig)。
// ダークでは、区切り線の色だと背景に沈むので、薄めた文字の色にする。回を結ぶ縦の線と同じ。
function StageConnector({ reached }: { reached: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="relative mx-0.5 mt-2 h-0.5 min-w-0 overflow-hidden rounded-full bg-border dark:bg-muted-foreground/30"
    >
      <m.span
        className="absolute inset-0 origin-left bg-foreground"
        initial={false}
        animate={{ scaleX: reached ? 1 : 0 }}
        transition={FILL}
      />
    </span>
  );
}

// 線の列の幅。名前の並びは、線の長さに上限を付け、段階が少ないときに列いっぱいに広がらないようにする。
// 詳細の本文の列(広い幅で約 480px)に、今の4つの段階を並べても、右に余白が残る長さにする。
const NAMED_CONNECTOR = "minmax(12px, 64px)";
const COMPACT_CONNECTOR = "minmax(12px, 28px)";

// 並びの格子の列。段階の列(auto)と線の列を交互に並べる。
function stageColumns(count: number, connector: string): string {
  return [
    "auto",
    ...Array.from({ length: count - 1 }, () => `${connector} auto`),
  ].join(" ");
}

// 読み上げで、各段階の状態を伝える。目では印で見分ける。
const STATE_TEXT: Partial<Record<StageState, string>> = {
  done: "済み",
  ended: "終えたが検証に通らず",
  failed: "ここで失敗",
  stopped: "ここで中断",
  paused: "ここで一時停止",
  confirming: "ここで確認待ち",
  canceled: "ここで中止",
};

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
  const reduceMotion = usePrefersReducedMotion();
  return (
    // 段階の列は名前の幅の auto、線の列は上限のある幅にした格子で並べ、左に寄せる(justify-start)。
    // 段階が少ないときは、線が上限で止まり、列いっぱいに広がらない。幅が足りないときは、線の列だけが縮む。
    // 名前の列は縮まないので、名前の幅が段階ごとに違っても、隣と重ならない。
    // 名前の並びでは、最初の段階の印の左端を、回の本文の左端に揃える。
    // 段階の列は名前の幅(min-w-11、44px)で、印(18px)を中央に置くので、その差の半分(13px)だけ左へ寄せる。
    <ol
      className={cn("grid items-start justify-start", !compact && "-ml-[13px]")}
      style={{
        gridTemplateColumns: stageColumns(
          stages.length,
          measure ? "12px" : compact ? COMPACT_CONNECTOR : NAMED_CONNECTOR,
        ),
      }}
    >
      {stages.map((stage, index) => {
        const text = STATE_TEXT[stage.state];
        // 今の段階と、止まった段階の名前を出す。
        const named =
          stage.state !== "done" &&
          stage.state !== "ended" &&
          stage.state !== "upcoming";
        return (
          <li
            key={stage.id}
            aria-current={named ? "step" : undefined}
            // 2つ目からの段階は、線の列と段階の列の2列にまたがり、列は並びの格子をそのまま使う(subgrid)。
            className={
              index === 0
                ? undefined
                : "col-span-2 grid grid-cols-subgrid items-start"
            }
          >
            {index > 0 &&
              (measure ? (
                <span />
              ) : (
                <StageConnector reached={stage.state !== "upcoming"} />
              ))}
            <span
              className={cn(
                "flex flex-col items-center gap-1.5",
                compact ? "min-w-[18px]" : "min-w-11",
              )}
            >
              {measure ? (
                <span className="size-[18px]" />
              ) : (
                <StageMark state={stage.state} reduceMotion={reduceMotion} />
              )}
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

// 示す段階の名前と位置(`検証 3/4`)と、直しの回数(`直し 1/2`)を、文で出す。名前の並びが幅に収まらないときに、段階の並びの下に置く。
// 段階と回数の文は、替わっても動かさず、1フレームで置き換える。透明から現すと、一瞬消えて、ちらついて見えるため。
// 直しの回数の行は、高さごと出し入れする。下のものを飛ばさずに押し下げるため。
// `showName` が false なら、名前と位置の行を出さず、直しの回数の行だけを出す。名前が並びに見えているときに使う。
function StageSummary({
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
        // 1行目は、最小の高さを持つ。並びが広い形と狭い形の間で替わっても、下の行が動かないため。
        <p className="flex min-h-7 items-center">
          <span>
            {label}
            {position !== undefined && (
              <span className="ml-1.5 text-muted-foreground tabular-nums">
                {position}
              </span>
            )}
          </span>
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
            <p className="text-muted-foreground tabular-nums">
              <WrappedText text={fixNote} />
            </p>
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
 * 縦の並びにはしない。状況のタブの回の並びの中に置くので、縦の線が二重になるため。
 * どちらの形にするかは、段階の数ではなく、名前の並びの幅を測って決める(`useFitsWidth`)。
 *
 * 段階が進むと、次の段階への線が左から右へ塗られ、塗りが届いてから印が替わる(終えた段階のチェックが弾み、今の段階の回るアイコンが現れる)。
 * 失敗、止まり、一時停止、中止すると、止まった段階の印が、× の丸、問いの印(入力待ちの状態と同じ)、一時停止、中止の印に替わる。その先の線は塗らない。
 * 検証で通らずに止まった実行の実装の段階は、塗らない丸と短い横線の印にする(`ended`)。
 * 最初の描画と読み直しでは、今の状態のまま描き、動かさない。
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
      <div className="text-note">
        <StageSummary progress={progress} showName={!fits} />
      </div>
    </div>
  );
}
