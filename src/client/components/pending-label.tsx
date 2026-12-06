import { CheckIcon, Loader2Icon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";

import { SELECTION_FADE } from "@/client/lib/motion";

/**
 * 待ちのあるボタンの中身。待ちが少し続いたら、文字を見えなくして、回る印を出す。
 *
 * 文字は不透明度 0 にするだけで、幅を保つ。ボタンには `relative` を付けること。
 * 保存のボタン(`SaveButton`)のほか、読み直す、確かめ直す、登録するなど、押して待つボタンにも使う。
 * `pending` のあいだ、見えなくなった文字の後ろに `pendingText` を読み上げに足す。
 * `pendingText` は、押した操作に合わせて呼ぶ側が決める(「読み込み中」「確かめ中」など)。保存でない操作に「保存中」を読み上げないため。
 * `done` のあいだは、同じく文字を見えなくして、チェックの印を出す。保存できたことを、幅を変えずに示すため。
 * 済んだことの読み上げは、呼ぶ側が受け持つ。
 *
 * @param pending 待ちの表示を出すか。速い処理で一瞬だけ出ないよう、呼ぶ側が少し続いたときだけ true にする。
 * @param pendingText `pending` のあいだ読み上げに足す、操作に合った文(「…中」の形)。
 */
export function PendingLabel({
  pending,
  pendingText,
  done = false,
  children,
}: {
  pending: boolean;
  pendingText: string;
  done?: boolean;
  children: ReactNode;
}) {
  // 2つが重なったときは、待ちを示す。今の状態のほうを伝えるため。
  const mark = pending ? "pending" : done ? "done" : undefined;
  return (
    <>
      {/* アイコンと文の間は、包むボタンの大きさごとの間隔(`gap`)を受け継ぐ。 */}
      <m.span
        className="inline-flex items-center gap-[inherit]"
        initial={false}
        animate={{ opacity: mark === undefined ? 1 : 0 }}
        transition={SELECTION_FADE}
      >
        {children}
      </m.span>
      {/* 見えない文字は読み上げに残るので、待っていることを足して伝える。 */}
      {pending && <span className="sr-only"> {pendingText}</span>}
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
