import { m } from "motion/react";

import { Phrases } from "@/client/components/phrases";
import type { RunProgressNote } from "@/client/features/work-items/lib/run-labels";
import { formatMinutes } from "@/client/lib/duration";
import { SELECTION_FADE } from "@/client/lib/motion";

/**
 * 進行中の段階と、経った時間(`実装 · 12 分`)。一覧の行の2行目と、詳細の「状態」の値の下に出す。
 *
 * 段階が替わったら、前の文を一度に置き換え、新しい文がその場で現れる(key が文)。
 * 最初からある文は、外の AnimatePresence の initial={false} で、現れる動きを飛ばす。読み直しでは key が同じなので動かない。
 * 経った時間は1分ごとに変える(useMinuteClock)。毎秒は変えない。
 */
export function ProgressNote({
  progress,
  now,
}: {
  progress: RunProgressNote;
  now: number;
}) {
  return (
    <>
      <m.span
        key={progress.phase}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={SELECTION_FADE}
      >
        <Phrases text={progress.phase} />
      </m.span>
      {" · "}
      <Phrases text={formatMinutes(now - progress.activeSinceMs)} />
    </>
  );
}
