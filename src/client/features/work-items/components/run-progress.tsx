import { CheckIcon, XIcon } from "lucide-react";
import { AnimatePresence, LayoutGroup, m } from "motion/react";
import { useId } from "react";

import { Phrases } from "@/client/components/phrases";
import type {
  RunPhase,
  RunResult,
} from "@/client/features/work-items/api/work-items-api";
import {
  PHASE_LABELS,
  phaseText,
} from "@/client/features/work-items/lib/run-labels";
import {
  RUN_STEPS,
  stepState,
} from "@/client/features/work-items/lib/run-summary";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  CHECK_SPRING,
  HEIGHT_REVEAL,
  SELECTION_FADE,
  SELECTION_SLIDE,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

type StepState = ReturnType<typeof stepState>;

// 段階の印。外の輪は、どの段階にも同じものを置く。
// 終えた段階は、塗った丸とチェックが弾んで現れる。動きを減らす設定では、大きさを変えず、不透明度だけで現れる。
// 最初の描画と読み直しでは、今の状態から始め、弾ませない(initial={false})。
function StepMark({
  state,
  failed,
  reduceMotion,
}: {
  state: StepState;
  failed: boolean;
  reduceMotion: boolean;
}) {
  const done = state === "done";
  return (
    <span
      aria-hidden="true"
      className="relative grid size-3.5 place-items-center"
    >
      <span className="absolute inset-0 rounded-full border border-muted-foreground/50" />
      {state === "current" &&
        (failed ? (
          <XIcon className="size-2.5" strokeWidth={3} />
        ) : (
          <span className="size-1.5 rounded-full bg-foreground" />
        ))}
      <m.span
        className="absolute inset-0 grid place-items-center rounded-full bg-foreground text-background"
        initial={false}
        animate={
          done
            ? { scale: 1, opacity: 1 }
            : { scale: reduceMotion ? 1 : 0.4, opacity: 0 }
        }
        transition={{ default: CHECK_SPRING, opacity: SELECTION_FADE }}
      >
        <CheckIcon className="size-2.5" strokeWidth={3.5} />
      </m.span>
      {/* 今の段階の印。段階が進むと、次の段階へ滑って移る。動きを減らす設定では、すぐ移る(MotionConfig)。 */}
      {state === "current" && (
        <m.span
          layoutId="run-step-marker"
          transition={SELECTION_SLIDE}
          // 角の丸みは style に書く。className の値は、印の伸び縮みで歪む。
          style={{ borderRadius: 9999 }}
          className="pointer-events-none absolute -inset-[3px] border-[1.5px] border-foreground"
        />
      )}
    </span>
  );
}

// 読み上げで、各段階の状態を伝える。目では印で見分ける。
function stepStateText(state: StepState, failed: boolean): string | undefined {
  if (state === "done") return "済み";
  if (state === "current" && failed) return "ここで失敗";
  return undefined;
}

/**
 * 実行の段階の並び(準備、実装、検証、PR)。終えた段階にチェックを、今の段階に印を付ける。
 *
 * 直し(`fixing`)は検証の段階に印を付け、その下に何回目かを添える(`直し 1/2`)。
 * 失敗した実行は、止まった段階に印を付け、その中に × を出す。
 * 印の `layoutId` は、`LayoutGroup` でこの部品の中に閉じ込める。ほかの部品の印と取り合わないため。
 * 別の作業項目へ移ると部品ごと作り直され、`useId` が替わるので、前の項目の印から滑ってこない。
 *
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined で、分母を出さない。
 */
export function RunProgress({
  run,
  fixLimit,
}: {
  run: {
    readonly phase: RunPhase;
    readonly fixCount: number;
    readonly result: RunResult;
  };
  fixLimit: number | undefined;
}) {
  const layoutGroupId = useId();
  const reduceMotion = usePrefersReducedMotion();
  const failed = run.result === "failed";
  const fixNote =
    run.phase === "fixing"
      ? phaseText(run.phase, run.fixCount, fixLimit)
      : undefined;

  return (
    <LayoutGroup id={layoutGroupId}>
      {/* 印の中心を、隣のラベル(1行の高さ)の中央にそろえるため、上を空ける。 */}
      <ol className="grid w-full grid-cols-4 pt-[7px] pb-1">
        {RUN_STEPS.map((step, index) => {
          const state = stepState(step, run);
          const stateText = stepStateText(state, failed);
          return (
            <li
              key={step}
              aria-current={state === "current" ? "step" : undefined}
              className="relative flex flex-col items-start"
            >
              {/* 次の段階の印へつなぐ線。印の右の少し先から、次の段階の手前までを結ぶ。 */}
              {index < RUN_STEPS.length - 1 && (
                <span
                  aria-hidden="true"
                  className="absolute top-[6.5px] right-1 left-[18px] h-px bg-border"
                />
              )}
              <StepMark
                state={state}
                failed={failed}
                reduceMotion={reduceMotion}
              />
              <span
                className={cn(
                  "mt-1 leading-5",
                  state === "upcoming" && "text-muted-foreground",
                  state === "current" && "font-medium",
                )}
              >
                {PHASE_LABELS[step]}
                {stateText !== undefined && (
                  <span className="sr-only">（{stateText}）</span>
                )}
              </span>
              {/* 直しの回数の行は、高さごと出し入れする。下の属性を飛ばさずに押し下げるため。 */}
              {/* 文は折り返さず、右の段階の下へはみ出させる。横は切らず、縦だけを切る。 */}
              <AnimatePresence initial={false}>
                {state === "current" && fixNote !== undefined && (
                  <m.div
                    key="fix-note"
                    className="overflow-y-clip"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={HEIGHT_REVEAL}
                  >
                    {/* 回数が替わったら、前の文を一度に置き換え、新しい文がその場で現れる(key が文)。 */}
                    {/* 最初の描画では、外の AnimatePresence の initial={false} で、現れる動きを飛ばす。 */}
                    <m.span
                      key={fixNote}
                      className="block leading-5 whitespace-nowrap text-muted-foreground tabular-nums"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={SELECTION_FADE}
                    >
                      <Phrases text={fixNote} />
                    </m.span>
                  </m.div>
                )}
              </AnimatePresence>
            </li>
          );
        })}
      </ol>
    </LayoutGroup>
  );
}
