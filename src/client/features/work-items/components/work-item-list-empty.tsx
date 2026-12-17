import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";

import { Phrases } from "@/client/components/phrases";
import { EASE_OUT } from "@/client/lib/motion";

const CROSSFADE = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.2, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } },
} as const;

// 追加のボタンの名前も場所も、文に書かない。狭い幅ではアイコンだけになり、名前が見えなくなるため。
// 右上と同じボタンも、ここに重ねて置かない。
// どのタブの空の表示も、同じ高さにする(min-h-44)。全部のタブが 0 件のときに切り替えると、点線の箱の高さが跳ぶため。
// ライトの点線は、区切り線の色だと白に沈むので、薄めた文字の色にし、ダークと同じくらい見えるようにする。
// 文は一文だけにする。
export function EmptyState({ text }: { text: string }) {
  return (
    <div className="mt-9 flex min-h-44 flex-col items-center justify-center rounded-xl border border-dashed border-muted-foreground/30 px-6 py-10 text-center dark:border-border">
      <p className="font-medium text-pretty">
        <Phrases text={text} />
      </p>
    </div>
  );
}

// 空の表示と一覧を入れ替える。大きさが違うので、伸び縮みさせず、不透明度で入れ替える。
export function ListOrEmpty({
  empty,
  emptyState,
  list,
}: {
  empty: boolean;
  emptyState: ReactNode;
  list: ReactNode;
}) {
  return (
    <AnimatePresence initial={false} mode="wait">
      {empty ? (
        <m.div key="empty" {...CROSSFADE}>
          {emptyState}
        </m.div>
      ) : (
        <m.div key="list" {...CROSSFADE}>
          {list}
        </m.div>
      )}
    </AnimatePresence>
  );
}
