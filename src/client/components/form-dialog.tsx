import { XIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { KeyboardEvent, ReactNode, RefObject } from "react";

import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  useVisualViewport,
  visibleRangeStyle,
} from "@/client/hooks/use-visual-viewport";
import { ROUND_ON_PHONE } from "@/client/lib/floating-surface";
import { FULL_SCREEN, FULL_SCREEN_RANGE } from "@/client/lib/full-screen";
import { isComposing } from "@/client/lib/keyboard";
import { EASE_OUT } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// ui の DialogContent の基本のクラスから、CSS の動き(animate-*、fade-*、zoom-*、duration-200)を除いたもの。
// 開閉は motion で動かすため、CSS の動きが重ならないようにする。
const DIALOG_CONTENT_BASE =
  "fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border bg-background p-6 shadow-lg outline-none sm:max-w-lg";

// スマホの幅では、枠と中身の範囲を分ける。枠は、キーボードの裏まで、画面のすべてを覆う。中身は、見えている範囲に並べる。
// 枠まで見えている範囲に合わせると、キーボードが上下に動く間、その隙間に、後ろの画面が透けて見える。
// ブラウザが見えている範囲の変化を知らせる時機は、キーボードの動きとそろわないため。
const VISIBLE_RANGE =
  "max-sm:absolute max-sm:inset-x-0 max-sm:top-[var(--viewport-top,0px)] max-sm:h-[var(--viewport-height,100dvh)]";

// 枠の種類ごとの、枠(`content`)、本文(`body`)、下端の行(`footer`)のクラス。
// 縦に中央寄せだと、エラーの文が出るたびにダイアログ全体が上下に動く。どれも、上端を固定する。
const FORM = {
  // スマホの幅では、画面いっぱいに広げる。
  // Tailwind の translate-* は CSS の translate を、motion は transform を使うので、両方が効く。
  content: cn(
    DIALOG_CONTENT_BASE,
    "flex flex-col gap-0 p-0 sm:top-[8vh] sm:max-h-[84vh] sm:max-w-xl sm:translate-y-0 max-sm:inset-0 max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0",
  ),
  range: cn(VISIBLE_RANGE, "max-sm:pb-[env(safe-area-inset-bottom)]"),
  body: "grid min-h-0 flex-1 content-start gap-6 overflow-y-auto px-6 pt-1 pb-6",
  // 狭い幅では折り返せるようにし、行の間は空けない。どれを1行目に置くかは、渡す中身が決める。
  footer:
    "relative flex items-center gap-3 border-t border-border px-6 py-3 max-sm:flex-wrap max-sm:gap-y-0",
};
const COMPOSER = {
  content: FULL_SCREEN,
  range: FULL_SCREEN_RANGE,
  body: "min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-3 pb-4",
  footer: "pb-[max(0px,calc(env(safe-area-inset-bottom)-var(--keyboard,0px)))]",
};
const PAPER = {
  content: cn(
    DIALOG_CONTENT_BASE,
    "top-[8vh] flex max-h-[84vh] max-w-[min(50rem,calc(100%-2rem))] translate-y-0 flex-col gap-0 rounded-2xl p-0 shadow-2xl sm:max-w-[min(50rem,calc(100%-2rem))]",
  ),
  range: "",
  // 何を流すかは、渡す中身が決める。
  body: "flex min-h-0 flex-1 flex-col",
  footer: "",
};
// 紙の窓の高さ。説明の長さや、エラーの出入りで、動かさない。
const PAPER_HEIGHT = "h-[min(84vh,46rem)]";

/** 書くことだけに使う画面(スマホの幅)の、上の帯。 */
type Composer = {
  /** 帯の右に並べる操作。右端に、主な操作(保存)を置く。 */
  readonly actions: ReactNode;
  /** 見出しの下の説明を、帯の下に見せるか。見せなければ、読み上げだけに残す。 */
  readonly showsDescription: boolean;
};

/** 1枚の紙のように書く窓の、上の帯と高さ。 */
type Paper = {
  /** 「閉じる」の左に置く操作。 */
  readonly actions: ReactNode;
  /** 見出しの下の説明を、帯の下に見せるか。見せなければ、読み上げだけに残す。 */
  readonly showsDescription: boolean;
  /** 高さを、中身に合わせるか。合わせなければ、いつも同じ高さにする。 */
  readonly fitsContent: boolean;
};

function Heading({
  title,
  description,
}: {
  title: string;
  description: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 px-6 pt-5 pb-4">
      <div className="grid min-w-0 flex-1 gap-1.5">
        {/* 見出しは、文節の切れ目でだけ改行する(docs/ui/principles.md の「日本語の改行」)。 */}
        <DialogTitle className="text-lg leading-tight font-semibold">
          <Phrases text={title} />
        </DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </div>
      <DialogClose asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="閉じる"
          className="-mt-1 -mr-2 shrink-0 text-muted-foreground"
        >
          <XIcon />
        </Button>
      </DialogClose>
    </div>
  );
}

function ComposerBar({
  title,
  description,
  composer,
}: {
  title: string;
  description: ReactNode;
  composer: Composer;
}) {
  return (
    <>
      <div className="flex items-center gap-2 px-4 pt-3 pb-1.5">
        <DialogClose asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="閉じる"
            className={cn("mr-auto", ROUND_ON_PHONE)}
          >
            <XIcon className="size-5" />
          </Button>
        </DialogClose>
        {composer.actions}
      </div>
      {/* 何の画面かは、開いた操作と、空の題の「タイトル」で分かる。見出しは、読み上げだけに残す。 */}
      <DialogTitle className="sr-only">{title}</DialogTitle>
      <DialogDescription
        className={
          composer.showsDescription
            ? "px-5 pt-1 text-note text-pretty"
            : "sr-only"
        }
      >
        {description}
      </DialogDescription>
    </>
  );
}

function PaperBar({
  title,
  description,
  paper,
}: {
  title: string;
  description: ReactNode;
  paper: Paper;
}) {
  return (
    <>
      <div className="flex min-h-12 items-center gap-2 px-6 pt-3 pb-1">
        {/* 書く題より目立たせない。 */}
        <DialogTitle className="mr-auto text-note leading-tight font-medium text-muted-foreground">
          {title}
        </DialogTitle>
        {paper.actions}
        <DialogClose asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="閉じる"
            className="-mr-2 shrink-0 text-muted-foreground"
          >
            <XIcon />
          </Button>
        </DialogClose>
      </div>
      <DialogDescription
        className={
          paper.showsDescription ? "px-6 pb-3 text-note text-pretty" : "sr-only"
        }
      >
        {description}
      </DialogDescription>
    </>
  );
}

// 枠の種類に合う、上の帯。
function TopBar({
  composer,
  paper,
  ...text
}: {
  title: string;
  description: ReactNode;
  composer: Composer | undefined;
  paper: Paper | undefined;
}) {
  if (composer !== undefined) {
    return <ComposerBar {...text} composer={composer} />;
  }
  if (paper !== undefined) return <PaperBar {...text} paper={paper} />;
  return <Heading {...text} />;
}

/**
 * 入力のダイアログの枠。
 *
 * 背景の幕、開閉の動き、見出しと×、本文のスクロール、下端の操作の行を持つ。欄と操作の中身は、使う側が渡す。
 * 閉じたときは、閉じる動きを終えてから中身を外す。変換中の Esc では閉じない。
 * スマホの幅では画面いっぱいに広げ、下端の行をキーボードの上に固定する。キーボードの裏も覆い、後ろの画面を見せない。
 *
 * `composer` を渡すと、書くことだけに使う画面にする(スマホの幅の、タスクの追加と編集)。
 * 保存を上の帯に置き、キーボードに隠れないようにする。下端の行には、選ぶ操作を置く。行の上の線は、渡す中身が引く。
 *
 * `paper` を渡すと、1枚の紙のように書く窓にする(スマホでない幅の、タスクの追加と編集)。
 * 見出しを小さくし、流す範囲と下端の行の形は、渡す中身に任せる。
 */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  contentRef,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onExitComplete,
  onSubmit,
  onKeyDown,
  composer,
  paper,
  children,
  footer,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  contentRef: RefObject<HTMLDivElement | null>;
  onOpenAutoFocus: (event: Event) => void;
  onCloseAutoFocus: (event: Event) => void;
  onExitComplete: () => void;
  onSubmit: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLFormElement>) => void;
  /** 書くことだけに使う画面にするときの、上の帯。ふつうのダイアログでは省く。 */
  composer?: Composer | undefined;
  /** 1枚の紙のように書く窓にするときの、上の帯と高さ。ふつうのダイアログでは省く。 */
  paper?: Paper | undefined;
  children: ReactNode;
  footer: ReactNode;
}) {
  const viewport = useVisualViewport(open);
  const reduceMotion = usePrefersReducedMotion();
  const frame =
    composer !== undefined ? COMPOSER : paper !== undefined ? PAPER : FORM;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* 閉じたときは、AnimatePresence が閉じる動きを終えてから外す。Radix の onCloseAutoFocus は外れたときに呼ばれる。 */}
      <AnimatePresence onExitComplete={onExitComplete}>
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay forceMount asChild>
              <m.div
                className="fixed inset-0 z-50 bg-black/50"
                initial={{ opacity: 0 }}
                animate={{
                  opacity: 1,
                  transition: { duration: 0.2, ease: EASE_OUT },
                }}
                exit={{
                  opacity: 0,
                  transition: { duration: 0.15, ease: EASE_OUT },
                }}
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content
              forceMount
              asChild
              onOpenAutoFocus={onOpenAutoFocus}
              onCloseAutoFocus={onCloseAutoFocus}
              onEscapeKeyDown={(event) => {
                // 変換を取り消す Esc で、ダイアログを閉じない。
                if (isComposing(event)) event.preventDefault();
              }}
            >
              <m.div
                ref={contentRef}
                // スマホの幅のときだけ、CSS がこの値で高さと位置を決める。
                style={visibleRangeStyle(viewport)}
                className={cn(
                  frame.content,
                  paper?.fitsContent === false && PAPER_HEIGHT,
                )}
                // 開くときは大きさを変えない。Chrome は、大きさが動き続けた箱の中身を、縮んだときの大きさで描いたまま使い続ける。
                // すると、乗せて色が変わった項目だけが描き直されて、持ち上がったように見える。
                initial={{ opacity: 0, y: 8 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { type: "spring", stiffness: 420, damping: 32 },
                }}
                exit={{
                  opacity: 0,
                  // 動きを減らす設定では、motion は大きさを動かさずに終わりの値へすぐ移す。
                  // 閉じ始めに一瞬で縮んで見えないよう、大きさを変えない。
                  ...(reduceMotion ? {} : { scale: 0.98 }),
                  transition: { duration: 0.12, ease: EASE_OUT },
                }}
              >
                <form
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault();
                    onSubmit();
                  }}
                  onKeyDown={onKeyDown}
                  // 下端の操作は、ホームの線に重ねない。
                  className={cn("flex min-h-0 flex-1 flex-col", frame.range)}
                >
                  <TopBar
                    title={title}
                    description={description}
                    composer={composer}
                    paper={paper}
                  />
                  <div className={frame.body}>{children}</div>
                  <div className={frame.footer}>{footer}</div>
                </form>
              </m.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </Dialog>
  );
}
