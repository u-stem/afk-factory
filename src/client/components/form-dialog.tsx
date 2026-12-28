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
  keyboardStyle,
  useVisualViewport,
} from "@/client/hooks/use-visual-viewport";
import { ROUND_ON_PHONE } from "@/client/lib/floating-surface";
import { isComposing } from "@/client/lib/keyboard";
import { EASE_OUT } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// ui の DialogContent の基本のクラスから、CSS の動き(animate-*、fade-*、zoom-*、duration-200)を除いたもの。
// 開閉は motion で動かすため、CSS の動きが重ならないようにする。
const DIALOG_CONTENT_BASE =
  "fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border bg-background p-6 shadow-lg outline-none sm:max-w-lg";

// 広い幅の枠。幅は、左の欄が書く幅を保ち、右の欄が種別の選択欄を折り返さずに収める広さにする。
// 幅は、70rem(1120px)と、画面の幅から左右の余白を引いた幅の、小さいほう。1024px の画面でも、左右に余白を残す。
// 本文の幅は、枠の幅から左右の余白(24px ずつ)を引いた値で、右の欄(24rem)と欄の間(2.5rem)を引いた残りが左の欄になる。
// 1120px の枠で左の欄は 648px、1024px の画面(枠は 992px)で 520px になる。
// 高さは、画面の高さの 88% と 50rem の小さいほう。右の欄に、流れの一覧まで収めるため、ほかの幅より高くする。
// 上端は画面の高さの 6%(ほかの幅は 8%)で、上端は、エラーが出入りしても動かさない。
// 高さが 88% のとき(画面の高さが約 909px までのとき)は、下の余白も 6% で、上と同じになる。
// それより高い画面では、50rem の上限が効いて、下の余白のほうが大きくなる。
// `h` だけでは足りない。基本の `sm:max-h-[84vh]` が、`h` を 84% で切るので、`lg:max-h-[88vh]` でも上書きする。
// 基本の `sm:top-[8vh]` も、`lg:top-[6vh]` で上書きする。
const WIDE_CONTENT =
  "lg:top-[6vh] lg:h-[min(88vh,50rem)] lg:max-h-[88vh] lg:max-w-[min(70rem,calc(100%-2rem))]";

// 本文の行を、中身の高さを下限に、枠の高さいっぱいまで伸ばす。中身が高ければ、本文がスクロールする。
const WIDE_BODY = "lg:grid-rows-[minmax(min-content,1fr)]";

// スマホの幅では、枠と中身の範囲を分ける。枠は、キーボードの裏まで、画面のすべてを覆う。中身は、見えている範囲に並べる。
// 枠まで見えている範囲に合わせると、キーボードが上下に動く間、その隙間に、後ろの画面が透けて見える。
// ブラウザが見えている範囲の変化を知らせる時機は、キーボードの動きとそろわないため。
const VISIBLE_RANGE =
  "max-sm:absolute max-sm:inset-x-0 max-sm:top-[var(--viewport-top,0px)] max-sm:h-[var(--viewport-height,100dvh)]";

// 書くことだけに使う画面の枠。角も線も持たない。
const COMPOSER_CONTENT = "fixed inset-0 z-50 bg-background outline-none";

// 書くことだけに使う画面の中身。`max-sm` より広い幅(768px 未満)でも使うので、幅の条件を付けずに、見えている範囲に並べる。
// 上と左右は、時計とノッチの裏を避ける。下は、キーボードの有無で変わるので、下端の行が避ける。
const COMPOSER_RANGE =
  "absolute inset-x-0 top-[var(--viewport-top,0px)] h-[var(--viewport-height,100dvh)] pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]";

type ViewportStyle = Record<`--${string}`, string>;

/** 書くことだけに使う画面(スマホの幅)の、上の帯。 */
type Composer = {
  /** 帯の右に並べる操作。右端に、主な操作(保存)を置く。 */
  readonly actions: ReactNode;
  /** 見出しの下の説明を、帯の下に見せるか。見せなければ、読み上げだけに残す。 */
  readonly showsDescription: boolean;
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
            ? "px-5 pt-1 text-[13px] text-pretty"
            : "sr-only"
        }
      >
        {description}
      </DialogDescription>
    </>
  );
}

/**
 * 入力のダイアログの枠。
 *
 * 背景の幕、開閉の動き、見出しと×、本文のスクロール、下端の操作の行を持つ。欄と操作の中身は、使う側が渡す。
 * 閉じたときは、閉じる動きを終えてから中身を外す。変換中の Esc では閉じない。
 * スマホの幅では画面いっぱいに広げ、下端の行をキーボードの上に固定する。キーボードの裏も覆い、後ろの画面を見せない。
 *
 * `wide` のときは、広い幅(`lg` 以上)で、枠を広げ、高さを固定する。
 * 本文を2つの欄に分けて並べ、説明の欄に残りの高さを使わせるため。高さが中身で決まらないので、エラーが出入りしても、枠の大きさは動かない。
 * 本文の行は、枠の高さいっぱいに伸ばす。伸ばした行の中で、使う側が高さを分ける。
 *
 * `composer` を渡すと、書くことだけに使う画面にする(スマホの幅の、タスクの追加と編集)。
 * 保存を上の帯に置き、キーボードに隠れないようにする。下端の行には、選ぶ操作を置く。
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
  wide = false,
  composer,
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
  /** 広い幅で、枠を広げ、本文を2つの欄に分けて並べるか。使う側の本文が、2つの欄の並びを持つときだけ渡す。 */
  wide?: boolean;
  /** 書くことだけに使う画面にするときの、上の帯。ふつうのダイアログでは省く。 */
  composer?: Composer | undefined;
  children: ReactNode;
  footer: ReactNode;
}) {
  const viewport = useVisualViewport(open);
  const reduceMotion = usePrefersReducedMotion();

  // スマホの幅のときだけ、CSS がこの値で高さと位置を決める。
  const style: ViewportStyle =
    viewport === undefined
      ? {}
      : {
          "--viewport-height": `${viewport.height}px`,
          "--viewport-top": `${viewport.top}px`,
          ...keyboardStyle(viewport),
        };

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
                style={style}
                // 縦に中央寄せだと、エラーの文が出るたびにダイアログ全体が上下に動く。上端を固定する。
                // スマホの幅では、画面いっぱいに広げる。
                // Tailwind の translate-* は CSS の translate を、motion は transform を使うので、両方が効く。
                className={
                  composer !== undefined
                    ? COMPOSER_CONTENT
                    : cn(
                        DIALOG_CONTENT_BASE,
                        wide && WIDE_CONTENT,
                        "flex flex-col gap-0 p-0 sm:top-[8vh] sm:max-h-[84vh] sm:max-w-xl sm:translate-y-0 max-sm:inset-0 max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0",
                      )
                }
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
                  className={cn(
                    "flex min-h-0 flex-1 flex-col",
                    composer === undefined
                      ? [
                          VISIBLE_RANGE,
                          "max-sm:pb-[env(safe-area-inset-bottom)]",
                        ]
                      : COMPOSER_RANGE,
                  )}
                >
                  {composer === undefined ? (
                    <Heading title={title} description={description} />
                  ) : (
                    <ComposerBar
                      title={title}
                      description={description}
                      composer={composer}
                    />
                  )}

                  <div
                    className={
                      composer === undefined
                        ? cn(
                            "grid min-h-0 flex-1 content-start gap-6 overflow-y-auto px-6 pt-1 pb-6",
                            wide && WIDE_BODY,
                          )
                        : "min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-3 pb-4"
                    }
                  >
                    {children}
                  </div>

                  {/* 下端の操作の行。狭い幅では折り返せるようにし、行の間は空けない。どれを1行目に置くかは、渡す中身が決める。 */}
                  <div
                    className={
                      composer === undefined
                        ? "relative flex items-center gap-3 border-t border-border px-6 py-3 max-sm:flex-wrap max-sm:gap-y-0"
                        : "border-t border-border pb-[max(0px,calc(env(safe-area-inset-bottom)-var(--keyboard,0px)))]"
                    }
                  >
                    {footer}
                  </div>
                </form>
              </m.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </Dialog>
  );
}
