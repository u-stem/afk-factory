import { Loader2Icon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";
import { Phrases } from "@/client/components/phrases";
import { Shortcut } from "@/client/components/shortcut";
import { Button } from "@/client/components/ui/button";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  EASE_OUT,
  MOTION_BUTTON_TRANSITION,
  SELECTION_FADE,
  SELECTION_SLIDE,
  tapMotion,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/** 欄の下のエラー。高さごと出し入れして、下の欄を滑らかに押し下げる。 */
export function FieldError({
  id,
  message,
}: {
  id: string;
  message: string | undefined;
}) {
  return (
    <AnimatePresence initial={false}>
      {message !== undefined && (
        // 文が別の文に替わるときは、箱を残して文字だけが替わる。
        <m.div
          className="overflow-hidden"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.2, ease: EASE_OUT }}
        >
          {/* 欄との隙間は、動く箱の中に持たせる。外に持たせると、高さ 0 でも隙間が残る。 */}
          <p id={id} className="pt-2 text-[13px] text-pretty text-destructive">
            <Phrases text={message} />
          </p>
        </m.div>
      )}
    </AnimatePresence>
  );
}

/**
 * 欄に結べないエラー(通信の失敗、サーバーのエラー)。保存の操作の近くに置く。
 *
 * 読み上げに伝える領域は、エラーの前から置いておく。
 * `failures` が増えるたびに文を作り直し、同じ文のエラーが続いても読み上げで知らせ直す。
 */
export function FormAlert({
  message,
  failures,
}: {
  message: string | undefined;
  failures: number;
}) {
  return (
    <p role="alert" className="text-pretty text-destructive">
      {message !== undefined && <Phrases key={failures} text={message} />}
    </p>
  );
}

/**
 * 下端の行の、知らせとエラーの欄。「破棄」の右、保存の操作の左に置く。
 *
 * 狭い幅では、行の1行目に置き、操作を2行目に送る。知らせの幅が足りなくなるため。
 * 1行目は、`visible` のあいだだけ場所を取り、出入りは高さごと動かす。
 * 下の操作はダイアログの下端に固定されているので、1行目が出入りしても動かない。
 * 広い幅では、操作と同じ行に置くので、高さを動かさない。
 */
export function FooterMessageRow({
  visible,
  children,
}: {
  visible: boolean;
  children: ReactNode;
}) {
  return (
    // 左の「破棄」が出入りして幅が変わるとき、文が飛ばずに滑って移るよう、位置だけを動かす。
    <m.div
      layout="position"
      transition={SELECTION_SLIDE}
      className="min-w-0 flex-1 text-sm max-sm:order-first max-sm:basis-full"
    >
      {/* 広い幅では、高さを CSS で auto に固定する。 */}
      <m.div
        className="max-sm:overflow-hidden sm:h-auto!"
        initial={false}
        animate={{ height: visible ? "auto" : 0 }}
        transition={{ duration: 0.2, ease: EASE_OUT }}
      >
        {/* 下の操作との隙間は、動く箱の中に持たせる。外に持たせると、高さ 0 でも隙間が残る。 */}
        <div className="max-sm:pb-2">{children}</div>
      </m.div>
    </m.div>
  );
}

/**
 * 保存のボタンの中身。保存が少し続いたら、文字を見えなくして、回る印を出す。
 *
 * 文字は不透明度 0 にするだけで、幅を保つ。ボタンには `relative` を付けること。
 */
function PendingLabel({
  pending,
  children,
}: {
  pending: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <m.span
        className="inline-flex items-center gap-2"
        initial={false}
        animate={{ opacity: pending ? 0 : 1 }}
        transition={SELECTION_FADE}
      >
        {children}
      </m.span>
      {/* 見えない文字は読み上げに残るので、保存中であることを足して伝える。 */}
      {pending && <span className="sr-only"> 保存中</span>}
      <AnimatePresence initial={false}>
        {pending && (
          <m.span
            aria-hidden="true"
            className="absolute inset-0 grid place-items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={SELECTION_FADE}
          >
            <Loader2Icon className="size-4 animate-spin" />
          </m.span>
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * 入力を捨てる「破棄」のボタン。下端の行の左端に、保存の操作から離して置く。
 *
 * `visible` が false の間は出さない。出入りは、大きさと不透明度で動かす。
 */
export function DiscardButton({
  visible,
  disabled,
  onClick,
}: {
  visible: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    // 消える「破棄」を流れから外す。右の文が、消え終わるのを待たずに滑り始められる。
    <AnimatePresence initial={false} mode="popLayout">
      {visible && (
        <Button
          asChild
          variant="ghost"
          disabled={disabled}
          onClick={onClick}
          className={cn(
            "-ml-4 shrink-0 text-muted-foreground",
            MOTION_BUTTON_TRANSITION,
          )}
        >
          <m.button
            type="button"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            // 消える間は押せないようにする。
            exit={{
              opacity: 0,
              // 動きを減らす設定では、一瞬で縮んで見えないよう、大きさを変えない。
              ...(reduceMotion ? {} : { scale: 0.96 }),
              pointerEvents: "none",
            }}
            transition={SELECTION_FADE}
            {...tapMotion(reduceMotion)}
          >
            破棄
          </m.button>
        </Button>
      )}
    </AnimatePresence>
  );
}

/**
 * フォームを送る保存のボタン。保存が少し続いたら、回る印を出す。
 *
 * 広い幅では、⌘ + Enter(Apple 以外は Ctrl + Enter)の印を添える。
 */
export function SaveButton({
  label,
  saving,
  pending,
}: {
  label: string;
  saving: boolean;
  pending: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <Button
      asChild
      className={cn("relative shrink-0", MOTION_BUTTON_TRANSITION)}
    >
      <m.button
        type="submit"
        {...tapMotion(reduceMotion)}
        aria-busy={saving || undefined}
      >
        <PendingLabel pending={pending}>
          {label}
          <span
            aria-hidden="true"
            className="max-sm:hidden [&_[data-slot=kbd]]:bg-primary-foreground/15 [&_[data-slot=kbd]]:text-primary-foreground"
          >
            <Shortcut letter="↵" />
          </span>
        </PendingLabel>
      </m.button>
    </Button>
  );
}
