import { Phrases } from "@/client/components/phrases";
import { StatsSection } from "@/client/features/stats/components/stats-section";
import { StatsTableView } from "@/client/features/stats/components/stats-table-view";
import { modelCallsView } from "@/client/features/stats/lib/model-calls";
import type { Metrics } from "@/shared/api-types";
import { MODEL_CALL_TEXT } from "@/shared/metrics-text";

/**
 * 期間のモデルの呼び出しを、モデルと effort の組ごとの表で並べる。「費用」のタブが、明細の下に置く。
 *
 * 何を並べるかは、`modelCallsView` が決める。ここは、決まったものを並べるだけである。
 * 表は、変更の区分の表と同じ部品(`StatsTableView`)で、節の形(控えめな見出しと、その下の区切り線)の下に置く。
 * 行がないときは、表の代わりに1文を、節の中の真ん中に出す。行が開いた数なので、変更の区分の表のような、決まった行は残さない。
 * 表の下に、記録が届いた起動の数を、1文で書く。数字が、期間のすべての起動のものではないと言うため。
 *
 * @param props.calls 枠のルートが読んだ、期間のモデルごとの呼び出し。
 */
export function ModelCalls({ calls }: { calls: Metrics["modelCalls"] }) {
  const view = modelCallsView(calls);
  return (
    <>
      <StatsSection title={MODEL_CALL_TEXT.title}>
        {view.kind === "table" ? (
          <StatsTableView table={view.table} />
        ) : (
          <p className="pt-8 pb-4 text-center text-sm text-pretty text-muted-foreground">
            <Phrases text={view.text} />
          </p>
        )}
      </StatsSection>
      {view.kind === "table" && (
        <p className="mt-4 text-note text-muted-foreground">{view.coverage}</p>
      )}
    </>
  );
}
