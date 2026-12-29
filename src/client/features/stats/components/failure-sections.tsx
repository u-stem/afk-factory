import {
  BoxedEmpty,
  BoxedRows,
  BoxedSection,
} from "@/client/features/stats/components/boxed-section";
import {
  internalErrorBox,
  reworkBox,
  stopReasonBox,
  waitingTimeRows,
} from "@/client/features/stats/lib/failure-breakdown";
import type { Metrics } from "@/shared/api-types";
import { FAILURE_TEXT } from "@/shared/metrics-text";

/**
 * 「失敗」のタブの節。推移の下に、問いごとの箱を4つ並べる。
 *
 * 何を並べるかは、`failure-breakdown.ts` が決める。ここは、決まったものを並べるだけである。
 * 広い幅では、行の多い理由の箱を左に置き、残りの3つを右に積む。
 *
 * @param props.metrics 枠のルートが読んだ、期間の数字。
 * @param props.now 今の時刻。日付に年を書くかを決める。
 */
export function FailureSections({
  metrics,
  now,
}: {
  metrics: Metrics;
  now: Date;
}) {
  return (
    <div className="mt-9 grid gap-x-6 gap-y-9 @3xl:grid-cols-2">
      <CountBox title="なぜ止まったか" box={stopReasonBox(metrics)} />
      <div className="grid min-w-0 content-start gap-y-9">
        <CountBox title="PR の後に何を直したか" box={reworkBox(metrics)} />
        <BoxedSection title="マージまでの時間（中央値）">
          <BoxedRows rows={waitingTimeRows(metrics)} />
        </BoxedSection>
        <CountBox
          title={FAILURE_TEXT.internalErrorGroups}
          box={internalErrorBox(metrics, now)}
        />
      </div>
    </div>
  );
}

function CountBox({
  title,
  box,
}: {
  title: string;
  box: ReturnType<typeof stopReasonBox>;
}) {
  return (
    <BoxedSection title={title}>
      {box.emptyText === undefined ? (
        <BoxedRows rows={box.rows} />
      ) : (
        <BoxedEmpty text={box.emptyText} />
      )}
    </BoxedSection>
  );
}
