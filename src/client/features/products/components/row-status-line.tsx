import { ChevronRightIcon } from "lucide-react";
import { m } from "motion/react";
import { type ReactNode, useId } from "react";

import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import { SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 文の後に、操作のボタンを間を空けて並べる。狭い幅では、ボタンを次の行へ折り返す。
function StatusActions({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <p className={cn("flex flex-wrap items-center gap-x-2 gap-y-1", className)}>
      {children}
    </p>
  );
}

/** 1行の小さな文を押して開く中身。 */
type RowStatusDetails = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** 開いた中に出すもの。 */
  readonly body: ReactNode;
  /** 開いた中の下に、操作の前に置く文。null なら操作だけを並べる。 */
  readonly note: string | null;
  /** 開いた中の下に、文の後に並べる、`xs` の操作のボタン(`RowActionButton`)。 */
  readonly actions: ReactNode;
};

/**
 * 一覧の行の下に出す、1行の小さな文。判断が要らない行の状態を出す。行の中身のすぐ下、帯より上に置く。
 *
 * 文は 13px の控えめな色にし、行の名前の左端に揃える。
 * `actions` は、文の後に間を空けて並べる、`xs` の操作のボタン(`RowActionButton`)。
 * `details` があれば、文を押すと中身が開く。開くと、右向きの矢印が下を向く(実行のタブの回と同じ)。
 * 中身は一度に出し入れし、高さは外の `HeightReveal` が動かす。中で高さを動かすと、外の箱が後から追い、二重に動くため。
 * 文が替わったら、前の文を一度に置き換え、新しい文がその場で現れる(`StateSwap`)。最初に描いたときの文は動かさない。
 */
export function RowStatusLine({
  text,
  actions,
  details,
}: {
  text: string;
} & (
  | { actions: ReactNode; details?: never }
  | { details: RowStatusDetails; actions?: never }
)) {
  const bodyId = useId();
  const label = (
    <StateSwap as="span" swapKey={text}>
      <Phrases text={text} />
    </StateSwap>
  );
  return (
    // 下の余白は、行の下の余白(8px)と揃える。後に帯が続いても、帯の区切り線に接しないため。
    // 行の高さは、帯と揃える。中の文は `Phrases` を通すので、包む側で `text-pretty` を付ける。
    <div className="pr-4 pb-2 pl-11 text-[13px] leading-5 text-pretty text-muted-foreground">
      {details === undefined ? (
        <StatusActions>
          {label}
          {actions}
        </StatusActions>
      ) : (
        <>
          <button
            type="button"
            aria-expanded={details.open}
            aria-controls={bodyId}
            onClick={() => details.onOpenChange(!details.open)}
            className="inline-flex items-center gap-1 rounded-sm text-left transition-colors outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {label}
            {/* 動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。 */}
            <m.span
              aria-hidden="true"
              className="inline-flex"
              initial={false}
              animate={{ rotate: details.open ? 90 : 0 }}
              transition={SIDEBAR_LABEL_TRANSITION}
            >
              <ChevronRightIcon className="size-3.5" />
            </m.span>
          </button>
          {/* `aria-controls` の先は、閉じている間も残す。 */}
          <div id={bodyId}>
            {details.open && (
              <div className="pt-1.5">
                {details.body}
                <StatusActions className="mt-1.5">
                  {details.note !== null && (
                    <span>
                      <Phrases text={details.note} />
                    </span>
                  )}
                  {details.actions}
                </StatusActions>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
