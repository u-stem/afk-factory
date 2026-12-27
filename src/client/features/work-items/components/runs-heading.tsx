import { AnimatePresence } from "motion/react";

import { HeightReveal } from "@/client/components/height-reveal";
import type { Run } from "@/client/features/work-items/api/work-items-api";
import { SectionHeading } from "@/client/features/work-items/components/section-heading";
import { runsTotalCostText } from "@/shared/total-cost-text";

/**
 * 回の並びの見出し。横に、すべての回の費用の合計を添える。
 *
 * 合計を出すときだけ、見出しごと置く(`runsTotalCostText`)。1回だけの項目では、すぐ下の回の金額が合計であり、見出しの名前も、回が言うことを繰り返すため。
 * 2回目の実行に費用がかかると、読み直しで現れるので、高さごと動かす。
 *
 * @param props `runs` は作業項目の実行のすべて。
 */
export function RunsHeading({
  runs,
}: {
  runs: readonly Pick<Run, "costUsd">[];
}) {
  const total = runsTotalCostText(runs);
  return (
    <AnimatePresence initial={false}>
      {total !== undefined && (
        <HeightReveal key="runs-heading">
          <div className="pb-2">
            <SectionHeading label="実行" aside={total} />
          </div>
        </HeightReveal>
      )}
    </AnimatePresence>
  );
}
