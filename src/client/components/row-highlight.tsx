import { m } from "motion/react";

import { ROW_HIGHLIGHT_FADE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 入ったばかりの行の、消えていく淡い地。タスクの一覧の行と、登録したものの一覧(リポジトリ)の行で使う。
 *
 * 行の中に置き、行を `relative isolate` にする。地は行の中身の後ろに、行いっぱいに敷く。
 * 最初からある行で動かすかは、呼ぶ側の `AnimatePresence` の `initial` が決める。動かさないときは、透明で描かれる。
 * `lit` が偽なら、後から入った行でも光らせない。行が入ったときの値だけを使う。
 * 行が角を切らないときは、`className` で地の角を丸める。
 */
export function RowHighlight({
  lit = true,
  className,
}: {
  lit?: boolean;
  className?: string;
}) {
  return (
    <m.span
      data-slot="row-highlight"
      aria-hidden="true"
      initial={lit ? { opacity: 1 } : false}
      animate={{ opacity: 0 }}
      transition={ROW_HIGHLIGHT_FADE}
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 bg-primary/10 dark:bg-primary/20",
        className,
      )}
    />
  );
}
