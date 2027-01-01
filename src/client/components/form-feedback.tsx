import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { Shortcut } from "@/client/components/shortcut";
import { TextParts } from "@/client/components/text-parts";
import { Button } from "@/client/components/ui/button";
import { WrappedText } from "@/client/components/wrapped-text";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  HEIGHT_REVEAL,
  MOTION_BUTTON_TRANSITION,
  SELECTION_SLIDE,
  tapMotion,
} from "@/client/lib/motion";
import type { TextPart } from "@/client/lib/text-parts";
import { cn } from "@/client/lib/utils";

/**
 * 欄の下に、高さごと出し入れする箱。下の欄や一覧を、飛ばさずに滑らかに押し下げる。
 *
 * 欄との隙間(`pt-2` など、置く場所に合わせた値)は、`children` の側に持たせる。外に持たせると、高さ 0 でも隙間が残る。
 * 中身が別の中身に替わるときは、箱を残して中身だけが替わる。
 * 欄のエラーと添え書きのほか、欄の下に出すもの(リポジトリの候補、タスクのプロダクトの欄など)にも使う。
 */
export function BelowFieldReveal({
  show,
  children,
}: {
  show: boolean;
  children: ReactNode;
}) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        // はみ出しは切るが、切る縁を箱の 4px 外にする。中のボタンや選択欄のフォーカスの輪(3px)が、箱の端で切れないため。
        // 動きの終わりで切るのをやめる形(transitionEnd)にしないのは、終わりが届かずに、切ったまま残ることがあるため。
        <m.div
          className="overflow-clip [overflow-clip-margin:4px]"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={HEIGHT_REVEAL}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
}

/**
 * 欄の下に、高さごと出し入れする1つの文。`message` が undefined のときは、場所を取らない。
 *
 * `className` には、文の色を渡す。
 */
function BelowFieldText({
  id,
  message,
  className,
}: {
  id: string;
  message: string | undefined;
  className: string;
}) {
  return (
    <BelowFieldReveal show={message !== undefined}>
      <p id={id} className={`pt-2 text-note text-pretty ${className}`}>
        {message !== undefined && <WrappedText text={message} />}
      </p>
    </BelowFieldReveal>
  );
}

/** 欄の下のエラー。高さごと出し入れして、下の欄を滑らかに押し下げる。 */
export function FieldError({
  id,
  message,
}: {
  id: string;
  message: string | undefined;
}) {
  return (
    <BelowFieldText id={id} message={message} className="text-destructive" />
  );
}

/** 欄の下の添え書き(変えられない理由など)。`FieldError` と同じく、高さごと出し入れする。 */
export function FieldHint({
  id,
  message,
}: {
  id: string;
  message: string | undefined;
}) {
  return (
    <BelowFieldText
      id={id}
      message={message}
      className="text-muted-foreground"
    />
  );
}

/**
 * 欄の下の添え書きのうち、パスや名前を、コードの字体で含むもの。`FieldHint` と同じく、高さごと出し入れする。
 *
 * @param parts 文の片。undefined のときは、場所を取らない。
 */
export function FieldNote({
  id,
  parts,
}: {
  id: string;
  parts: readonly TextPart[] | undefined;
}) {
  return (
    <BelowFieldReveal show={parts !== undefined}>
      <p id={id} className="pt-2 text-note text-pretty text-muted-foreground">
        {parts !== undefined && <TextParts parts={parts} />}
      </p>
    </BelowFieldReveal>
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
      {message !== undefined && <WrappedText key={failures} text={message} />}
    </p>
  );
}

/**
 * 下端の行の、知らせとエラーの欄。左の操作の右、保存の操作の左に置く。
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
    // 左の操作が出入りして幅が変わるとき、文が飛ばずに滑って移るよう、位置だけを動かす。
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
        transition={HEIGHT_REVEAL}
      >
        {/* 下の操作との隙間は、動く箱の中に持たせる。外に持たせると、高さ 0 でも隙間が残る。 */}
        <div className="max-sm:pb-2">{children}</div>
      </m.div>
    </m.div>
  );
}

/**
 * フォームを送る保存のボタン。保存が少し続いたら、回る印を出す。
 *
 * 広い幅では、⌘ + Enter(Apple 以外は Ctrl + Enter)の印を添える。
 * Enter だけで送る入力欄に置くときは、`showShortcut` を false にして、印を出さない。
 * `disabled` は、押せない見た目と読み上げ(`aria-disabled`)にする。フォーカスは受けたまま残す。
 * `outline` は、隣にもっと勧める操作があるときに、枠線だけの見た目にする。打鍵の印は、塗りの地に合わせた色なので、出さない。
 * `saved` のあいだは、文字の代わりにチェックの印を出す(`PendingLabel` の `done`)。
 * `pendingText` は、回る印の間に読み上げに足す文。保存でない操作(承認など)では、その操作に合った文を渡す。
 * `describedBy` は、ボタンが何をするかを言う文の要素の `id`。読み上げが、ボタンの名前の後に読む。
 * 送るかどうかは、フォームの `onSubmit` が決める。
 */
export function SaveButton({
  label,
  saving,
  pending,
  pendingText = "保存中",
  saved = false,
  showShortcut = true,
  disabled = false,
  outline = false,
  describedBy,
  className,
}: {
  label: string;
  saving: boolean;
  pending: boolean;
  pendingText?: string;
  saved?: boolean;
  showShortcut?: boolean;
  disabled?: boolean;
  outline?: boolean;
  describedBy?: string;
  className?: string;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <Button
      asChild
      variant={outline ? "outline" : "default"}
      className={cn(
        // 押せない見た目のときは、ホバーで地の色を変えない。押せるように見えてしまうため。
        "relative shrink-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
        outline
          ? "aria-disabled:hover:bg-background dark:aria-disabled:hover:bg-input/30"
          : "aria-disabled:hover:bg-primary",
        MOTION_BUTTON_TRANSITION,
        className,
      )}
    >
      <m.button
        type="submit"
        {...(disabled ? {} : tapMotion(reduceMotion))}
        aria-busy={saving || undefined}
        aria-disabled={disabled || undefined}
        aria-describedby={describedBy}
      >
        <PendingLabel pending={pending} pendingText={pendingText} done={saved}>
          {label}
          {showShortcut && !outline && (
            // 打鍵の地は塗らず、枠にする。薄く塗ると、ボタンの地との混ざりで、字の濃淡の差が 4.5:1 を割るため。
            <span
              aria-hidden="true"
              className="max-sm:hidden [&_[data-slot=kbd]]:bg-transparent [&_[data-slot=kbd]]:text-primary-foreground [&_[data-slot=kbd]]:ring-1 [&_[data-slot=kbd]]:ring-primary-foreground/40 [&_[data-slot=kbd]]:ring-inset"
            >
              <Shortcut letter="↵" />
            </span>
          )}
        </PendingLabel>
      </m.button>
    </Button>
  );
}
