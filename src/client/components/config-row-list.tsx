import { CircleMinusIcon, PlusIcon } from "lucide-react";
import { AnimatePresence, m, useIsPresent } from "motion/react";
import { type ReactNode, type Ref, useId } from "react";

import { FieldError } from "@/client/components/form-feedback";
import { TextParts } from "@/client/components/text-parts";
import { Button } from "@/client/components/ui/button";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  HEIGHT_REVEAL,
  MOTION_BUTTON_TRANSITION,
  tapMotion,
} from "@/client/lib/motion";
import { code } from "@/client/lib/text-parts";
import { cn } from "@/client/lib/utils";

/**
 * 行を足し消しできる並びの、1つの節。見出し、行、「足す」、並びの誤りを、上から並べる。
 *
 * 読み上げでは、見出しを節のまとまりの名前にする。行の欄の名前は、並びの名前を繰り返さず、位置だけにする(`approvalRowLabels`)。
 * 行は、ID を `key` にした `ConfigRow` を並べる。開いたときからある行は動かさず、あとから足した行だけを動かす(`initial={false}`)。
 * 並びの誤り(行の数の誤り)は「足す」の下に出し、「足す」と結ぶ。
 */
export function ConfigRowList({
  title,
  keyName,
  columns,
  addLabel,
  onAdd,
  addRef,
  error,
  session,
  children,
}: {
  title: string;
  /** 設定のファイルのキー。見出しの右に、コードの字体で添える。 */
  keyName?: string;
  /** 行が2つの欄を持つとき、広い幅で欄の上に出す列の見出し。狭い幅では、欄が縦に並ぶので出さない。欄の名前は、行ごとに付いている。 */
  columns?: readonly [string, string];
  addLabel: string;
  onAdd: () => void;
  addRef: Ref<HTMLButtonElement>;
  error: string | undefined;
  /**
   * 開いた回数。行の並びと誤りの文を、開き方ごとに作り直す鍵にする。
   * 閉じる動きの途中に開き直したときに、前の開き方の行が出ていき、新しい行が入る動きを見せないため。
   */
  session: number;
  children: ReactNode;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const id = useId();
  const titleId = `${id}-title`;
  const errorId = `${id}-error`;
  return (
    <div role="group" aria-labelledby={titleId}>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <p id={titleId} className="text-sm leading-none font-medium">
          {title}
        </p>
        {keyName !== undefined && (
          <span className="shrink-0">
            <TextParts parts={[code(keyName)]} />
          </span>
        )}
      </div>
      {columns !== undefined && (
        // 行の欄と同じ並びに合わせる。右の「消す」の分(40px)を空ける。行の欄には名前が付いているので、読み上げからは外す。
        <div
          aria-hidden="true"
          className="mb-1 hidden gap-2 pr-10 text-[13px] text-muted-foreground sm:grid sm:grid-cols-[10rem_minmax(0,1fr)]"
        >
          <span>{columns[0]}</span>
          <span>{columns[1]}</span>
        </div>
      )}
      <AnimatePresence key={`rows-${session}`} initial={false}>
        {children}
      </AnimatePresence>
      <Button
        asChild
        variant="ghost"
        size="sm"
        className={cn("text-muted-foreground", MOTION_BUTTON_TRANSITION)}
      >
        <m.button
          ref={addRef}
          type="button"
          onClick={onAdd}
          aria-invalid={error !== undefined || undefined}
          aria-describedby={error === undefined ? undefined : errorId}
          {...tapMotion(reduceMotion)}
        >
          <PlusIcon aria-hidden="true" />
          {addLabel}
        </m.button>
      </Button>
      <FieldError key={`error-${session}`} id={errorId} message={error} />
    </div>
  );
}

/**
 * 並びの1行。高さ 0 から伸びて入り、縮んで出る(`HEIGHT_REVEAL`。欄のエラーや、作業項目のダイアログの欄の出入りと揃える)。左に欄、右に「消す」を置く。
 *
 * 出ていく間は、触れなくする。消した行の欄へ、フォーカスや入力が入らないようにするため。
 * 行の間の隙間は、動く箱の中に持たせる。外に持たせると、高さ 0 でも隙間が残るため。
 */
export function ConfigRow({
  removeLabel,
  onRemove,
  className,
  children,
}: {
  removeLabel: string;
  onRemove: () => void;
  /** 行の下の隙間など、中の並びに足すクラス。 */
  className?: string;
  children: ReactNode;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const present = useIsPresent();
  return (
    // はみ出しは切るが、切る縁を箱の 4px 外にする。欄のフォーカスの輪(3px)が、箱の端で切れないため。
    <m.div
      className="overflow-clip [overflow-clip-margin:4px]"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={HEIGHT_REVEAL}
      inert={!present}
    >
      <div className={cn("flex items-start gap-2 pb-2", className)}>
        <div className="min-w-0 flex-1">{children}</div>
        {/* 欄(36px)の1行目の縦の中央に揃える。 */}
        <Button
          asChild
          variant="ghost"
          size="icon-sm"
          className={cn(
            "mt-0.5 text-muted-foreground",
            MOTION_BUTTON_TRANSITION,
          )}
        >
          <m.button
            type="button"
            onClick={onRemove}
            aria-label={removeLabel}
            {...tapMotion(reduceMotion)}
          >
            <CircleMinusIcon aria-hidden="true" />
          </m.button>
        </Button>
      </div>
    </m.div>
  );
}
