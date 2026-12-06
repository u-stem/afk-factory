import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import type { RunProgressNote } from "@/client/features/work-items/lib/run-labels";
import { formatMinutes } from "@/client/lib/duration";

/**
 * 進行中の段階と、経った時間(`実装 · 12 分`)。一覧の行の2行目と、詳細の「状態」の値の下に出す。
 *
 * 段階が替わったら、前の文を一度に置き換え、新しい文がその場で現れる(`StateSwap`)。
 * 最初に描いた文と、読み直しで替わらなかった文は動かさない。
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
      <StateSwap as="span" swapKey={progress.phase}>
        <Phrases text={progress.phase} />
      </StateSwap>
      {" · "}
      <Phrases text={formatMinutes(now - progress.activeSinceMs)} />
    </>
  );
}
