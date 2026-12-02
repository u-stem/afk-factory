import { Loader2Icon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";
import { EASE_OUT, SELECTION_FADE } from "@/client/lib/motion";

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
          <p id={id} className="pt-2 text-[13px] text-destructive">
            {message}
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
    <p role="alert" className="text-destructive">
      {message !== undefined && <span key={failures}>{message}</span>}
    </p>
  );
}

/**
 * 保存のボタンの中身。保存が少し続いたら、文字を見えなくして、回る印を出す。
 *
 * 文字は不透明度 0 にするだけで、幅を保つ。ボタンには `relative` を付けること。
 */
export function PendingLabel({
  pending,
  children,
}: {
  pending: boolean;
  children: ReactNode;
}) {
  return (
    <>
      {/* 保存が続く間は、文字を不透明度 0 にするだけにする。幅が残るので、ボタンの幅が変わらない。 */}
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
