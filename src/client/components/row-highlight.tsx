import { m } from "motion/react";

import { ROW_HIGHLIGHT_FADE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 入ったばかりの行の、消えていく淡い地。作業項目の一覧の行と、登録したものの一覧(リポジトリ)の行で使う。
 *
 * 行の中に置き、行を `relative isolate` にする。地は行の中身の後ろに、行いっぱいに敷く。
 * 最初からある行で動かすかは、呼ぶ側の `AnimatePresence` の `initial` が決める。動かさないときは、透明で描かれる。
 * 行が角を切らないときは、`className` で地の角を丸める。
 */
export function RowHighlight({ className }: { className?: string }) {
  return (
    <m.span
      aria-hidden="true"
      initial={{ opacity: 1 }}
      animate={{ opacity: 0 }}
      transition={ROW_HIGHLIGHT_FADE}
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 bg-primary/10 dark:bg-primary/20",
        className,
      )}
    />
  );
}
