import { CheckIcon, Loader2Icon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";

import { Phrases } from "@/client/components/phrases";
import { Shortcut } from "@/client/components/shortcut";
import { Button } from "@/client/components/ui/button";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  HEIGHT_REVEAL,
  MOTION_BUTTON_TRANSITION,
  SELECTION_FADE,
  SELECTION_SLIDE,
  tapMotion,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 欄の下に、高さごと出し入れする箱。下の欄や一覧を、飛ばさずに滑らかに押し下げる。
 *
 * 欄との隙間(`pt-2` など、置く場所に合わせた値)は、`children` の側に持たせる。外に持たせると、高さ 0 でも隙間が残る。
 * 中身が別の中身に替わるときは、箱を残して中身だけが替わる。
 * 欄のエラーと添え書きのほか、欄の下に出すもの(リポジトリの候補、作業項目のプロダクトの欄など)にも使う。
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
 * `className` には、文の色を渡す。`action` は、文の後ろに添える(リンクなど)。
 */
function BelowFieldText({
  id,
  message,
  className,
  action,
}: {
  id: string;
  message: string | undefined;
  className: string;
  action?: ReactNode;
}) {
  return (
    <BelowFieldReveal show={message !== undefined}>
      <p id={id} className={`pt-2 text-[13px] text-pretty ${className}`}>
        {message !== undefined && <Phrases text={message} />}
        {action !== undefined && <> {action}</>}
      </p>
    </BelowFieldReveal>
  );
}

/**
 * 欄の下のエラー。高さごと出し入れして、下の欄を滑らかに押し下げる。
 *
 * `action` は、文の後ろに添えるリンクなど。文と同じ箱で出入りする。
 */
export function FieldError({
  id,
  message,
  action,
}: {
  id: string;
  message: string | undefined;
  action?: ReactNode;
}) {
  return (
    <BelowFieldText
      id={id}
      message={message}
      className="text-destructive"
      action={action}
    />
  );
}

/** 欄の下の添え書き(例の文、上限の知らせなど)。`FieldError` と同じく、高さごと出し入れする。 */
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
 * 保存のボタンの中身。保存が少し続いたら、文字を見えなくして、回る印を出す。
 *
 * 文字は不透明度 0 にするだけで、幅を保つ。ボタンには `relative` を付けること。
 * 保存のボタンのほか、押して保存するボタン(リポジトリの候補など)にも使う。
 * `done` のあいだは、同じく文字を見えなくして、チェックの印を出す。保存できたことを、幅を変えずに示すため。
 * 済んだことの読み上げは、呼ぶ側が受け持つ。
 */
export function PendingLabel({
  pending,
  done = false,
  children,
}: {
  pending: boolean;
  done?: boolean;
  children: ReactNode;
}) {
  // 2つが重なったときは、保存中を示す。今の状態のほうを伝えるため。
  const mark = pending ? "pending" : done ? "done" : undefined;
  return (
    <>
      <m.span
        className="inline-flex items-center gap-2"
        initial={false}
        animate={{ opacity: mark === undefined ? 1 : 0 }}
        transition={SELECTION_FADE}
      >
        {children}
      </m.span>
      {/* 見えない文字は読み上げに残るので、保存中であることを足して伝える。 */}
      {pending && <span className="sr-only"> 保存中</span>}
      <AnimatePresence initial={false}>
        {mark !== undefined && (
          <m.span
            key={mark}
            aria-hidden="true"
            className="absolute inset-0 grid place-items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={SELECTION_FADE}
          >
            {mark === "pending" ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <CheckIcon className="size-4" />
            )}
          </m.span>
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * フォームを送る保存のボタン。保存が少し続いたら、回る印を出す。
 *
 * 広い幅では、⌘ + Enter(Apple 以外は Ctrl + Enter)の印を添える。
 * Enter だけで送る入力欄に置くときは、`showShortcut` を false にして、印を出さない。
 * `disabled` は、押せない見た目と読み上げ(`aria-disabled`)にする。フォーカスは受けたまま残す。
 * `saved` のあいだは、文字の代わりにチェックの印を出す(`PendingLabel` の `done`)。
 * 送るかどうかは、フォームの `onSubmit` が決める。
 */
export function SaveButton({
  label,
  saving,
  pending,
  saved = false,
  showShortcut = true,
  disabled = false,
}: {
  label: string;
  saving: boolean;
  pending: boolean;
  saved?: boolean;
  showShortcut?: boolean;
  disabled?: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <Button
      asChild
      className={cn(
        // 押せない見た目のときは、ホバーで地の色を変えない。押せるように見えてしまうため。
        "relative shrink-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-primary",
        MOTION_BUTTON_TRANSITION,
      )}
    >
      <m.button
        type="submit"
        {...(disabled ? {} : tapMotion(reduceMotion))}
        aria-busy={saving || undefined}
        aria-disabled={disabled || undefined}
      >
        <PendingLabel pending={pending} done={saved}>
          {label}
          {showShortcut && (
            <span
              aria-hidden="true"
              className="max-sm:hidden [&_[data-slot=kbd]]:bg-primary-foreground/15 [&_[data-slot=kbd]]:text-primary-foreground"
            >
              <Shortcut letter="↵" />
            </span>
          )}
        </PendingLabel>
      </m.button>
    </Button>
  );
}
