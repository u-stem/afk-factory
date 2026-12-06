import { ChevronRightIcon } from "lucide-react";
import { m } from "motion/react";
import {
  Children,
  Fragment,
  isValidElement,
  type ReactNode,
  useId,
} from "react";

import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import { SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 文と文の形のボタンを、「·」で区切って1行に並べる。文字列は、文節の切れ目でだけ改行する(`Phrases`)。
// 鍵は `Children.toArray` が振る。条件で出し入れする片があっても、ほかの片を作り直さないため。
function StatusParts({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <p className={cn("flex flex-wrap items-center gap-x-1.5", className)}>
      {Children.toArray(children).map((part, index) => (
        <Fragment key={isValidElement(part) ? part.key : index}>
          {index > 0 && <span aria-hidden="true">·</span>}
          {typeof part === "string" ? (
            <span>
              <Phrases text={part} />
            </span>
          ) : (
            part
          )}
        </Fragment>
      ))}
    </p>
  );
}

/** 1行の小さな文を押して開く中身。 */
export type RowStatusDetails = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** 開いた中に出すもの。 */
  readonly body: ReactNode;
  /** 開いた中の下に、「·」で区切って並べる文と文の形のボタン。文は文字列で渡す。 */
  readonly parts: readonly ReactNode[];
};

/**
 * 一覧の行の下に出す、1行の小さな文。判断が要らない行の状態を出す。
 *
 * 文は 13px の控えめな色にし、行の名前の左端に揃える。
 * `actions` は、文の後に「·」で区切って並べる、文の形のボタン(`RowTextButton`)。
 * `details` があれば、文を押すと中身が開く。開くと、右向きの矢印が下を向く(実行のタブの回と同じ)。
 * 中身は一度に出し入れし、高さは外の `HeightReveal` が動かす。中で高さを動かすと、外の箱が後から追い、二重に動くため。
 * 文が替わったら、前の文を一度に置き換え、新しい文がその場で現れる(`StateSwap`)。最初に描いたときの文は動かさない。
 * `message` は、下に出す知らせ(読み上げの領域など)。
 */
export function RowStatusLine({
  text,
  actions,
  details,
  message,
}: {
  text: string;
  message?: ReactNode;
} & (
  | { actions: readonly ReactNode[]; details?: never }
  | { details: RowStatusDetails; actions?: never }
)) {
  const bodyId = useId();
  const label = (
    <StateSwap as="span" swapKey={text}>
      <Phrases text={text} />
    </StateSwap>
  );
  return (
    // 下の余白は、行の下の余白(8px)と揃える。中の文は `Phrases` を通すので、包む側で `text-pretty` を付ける。
    <div className="pr-4 pb-2 pl-11 text-[13px] text-pretty text-muted-foreground">
      {details === undefined ? (
        <StatusParts>
          {label}
          {actions}
        </StatusParts>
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
                <StatusParts className="mt-1.5">{details.parts}</StatusParts>
              </div>
            )}
          </div>
        </>
      )}
      {message}
    </div>
  );
}
