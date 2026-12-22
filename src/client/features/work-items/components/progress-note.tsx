import { Phrases } from "@/client/components/phrases";
import { formatMinutes } from "@/shared/duration";
import { REVISION_MARK, type RunProgressNote } from "@/shared/run-labels";

/**
 * 進行中の段階と、経った時間(`実装 · 12分`)。一覧の行の2行目と、詳細の「状態」の値の下に出す。
 * 修正の実行では、段階の前に「修正」を置く(`修正 · 実装 · 12分`)。
 *
 * 段階が替わったら、動かさずに、1フレームで置き換える。読み直しで替わる短い文なので、透明から現すと、一瞬消えて、ちらついて見えるため。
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
      {progress.revision && `${REVISION_MARK} · `}
      <Phrases text={progress.phase} />
      {" · "}
      <Phrases text={formatMinutes(now - progress.activeSinceMs)} />
    </>
  );
}
