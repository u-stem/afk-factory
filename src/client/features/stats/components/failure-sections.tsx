import type { ComponentType } from "react";

import {
  BoxedEmpty,
  BoxedRows,
  BoxedSection,
} from "@/client/features/stats/components/boxed-section";
import {
  internalErrorBox,
  reworkBox,
  stopReasonBox,
  type StopReasonRow,
  waitingTimeRows,
} from "@/client/features/stats/lib/failure-breakdown";
import { withNote } from "@/client/features/stats/lib/stat-format";
import {
  factoryWideNote,
  type StatsScope,
} from "@/client/features/stats/lib/stats-scope";
import type { Metrics } from "@/shared/api-types";
import { FAILURE_TEXT } from "@/shared/metrics-text";

/**
 * 「失敗」のタブの節。推移の下に、問いごとの箱を4つ並べる。
 *
 * 何を並べるかは、`failure-breakdown.ts` が決める。ここは、決まったものを並べるだけである。
 * 広い幅では、行の多い理由の箱を左に置き、残りの3つを右に積む。
 *
 * @param props.metrics 枠のルートが読んだ、期間の数字。
 * @param props.scope 数字と一緒に届いた絞り込み。内部エラーの箱の見出しに、全体の数字であることを添えるかを決める。
 * @param props.now 今の時刻。タスクが止まった日に、年を書くかを決める。
 * @param props.ReasonRows 止まった理由の行を並べる部品(`StopReasonRows`)。行の中にタスクへのリンクを持つので、ルートが渡す。
 */
export function FailureSections({
  metrics,
  scope,
  now,
  ReasonRows,
}: {
  metrics: Metrics;
  scope: StatsScope;
  now: Date;
  ReasonRows: ComponentType<{ rows: readonly StopReasonRow[] }>;
}) {
  const reasons = stopReasonBox(metrics, now);
  return (
    <div className="mt-9 grid gap-x-6 gap-y-9 @3xl:grid-cols-2">
      <BoxedSection title="なぜ止まったか">
        {reasons.emptyText === undefined ? (
          <ReasonRows rows={reasons.rows} />
        ) : (
          <BoxedEmpty text={reasons.emptyText} />
        )}
      </BoxedSection>
      <div className="grid min-w-0 content-start gap-y-9">
        <CountBox title="PR の後に何を直したか" box={reworkBox(metrics)} />
        <BoxedSection title="マージまでの時間（中央値）">
          <BoxedRows rows={waitingTimeRows(metrics)} />
        </BoxedSection>
        <CountBox
          title={withNote(
            FAILURE_TEXT.internalErrorGroups,
            factoryWideNote("internalErrors", scope),
          )}
          box={internalErrorBox(metrics)}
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
  box: ReturnType<typeof reworkBox>;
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
