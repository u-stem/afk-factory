import {
  BoxedEmpty,
  BoxedRows,
  BoxedSection,
  BoxNote,
} from "@/client/features/stats/components/boxed-section";
import {
  modelCosts,
  reviewCostRows,
  workCosts,
} from "@/client/features/stats/lib/cost-breakdown";
import type { Metrics } from "@/shared/api-types";

/**
 * 「費用」のタブの節。推移の下に、問いごとの箱を3つ、広い幅では横に、狭い幅では縦に並べる。
 *
 * 何を並べるかは、`cost-breakdown.ts` が決める。ここは、決まったものを並べるだけである。
 *
 * @param props.metrics 枠のルートが読んだ、期間の数字。
 */
export function CostSections({ metrics }: { metrics: Metrics }) {
  const work = workCosts(metrics);
  const models = modelCosts(metrics.modelCalls);
  return (
    <div className="mt-9 grid gap-x-6 gap-y-9 @3xl:grid-cols-3">
      <BoxedSection title="何に使ったか">
        <BoxedRows rows={work.rows} />
        {work.note !== undefined && <BoxNote text={work.note} />}
      </BoxedSection>
      <BoxedSection title="どのモデルに使ったか">
        {models.emptyText === undefined ? (
          <BoxedRows rows={models.rows} />
        ) : (
          <BoxedEmpty text={models.emptyText} />
        )}
        {models.note !== undefined && <BoxNote text={models.note} />}
      </BoxedSection>
      <BoxedSection title="レビュー1回の費用">
        <BoxedRows rows={reviewCostRows(metrics)} />
      </BoxedSection>
    </div>
  );
}
