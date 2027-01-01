import { type ReactNode, useState } from "react";

import { SegmentedChoice } from "@/client/components/segmented-choice";
import {
  BoxedRows,
  BoxedSection,
  BoxNote,
} from "@/client/features/stats/components/boxed-section";
import { CompareTableView } from "@/client/features/stats/components/compare-table-view";
import {
  CHANGE_SPLIT_OPTIONS,
  changeBreakdown,
  type ChangeSplit,
  changeSplitHandler,
} from "@/client/features/stats/lib/change-breakdown";
import {
  auditsEmptyText,
  findingFollowUpRows,
  missedRows,
  reviewResultsTable,
} from "@/client/features/stats/lib/review-results";
import type { AuditProposals, Metrics } from "@/shared/api-types";

/**
 * 「品質」のタブの節。推移の下に、問いごとのまとまりを4つ並べる。
 *
 * 何を並べるかは、`change-breakdown.ts` と `review-results.ts` が決める。ここは、決まったものを並べるだけである。
 * 広い幅では、変更の表を幅いっぱいに置き、その下に、レビューの表と、残りの2つを左右に並べる。
 *
 * @param props.metrics 枠のルートが読んだ、期間の数字。
 * @param props.audits 期間の監査の数。
 * @param props.auditsEnabled 設定の「マージした PR の監査」が入か。切のときの空の文を決める。
 * @param props.proposalsLink 「見逃し」の見出しの右に置く、監査が挙げた提案の一覧へのリンク。
 */
export function QualitySections({
  metrics,
  audits,
  auditsEnabled,
  proposalsLink,
}: {
  metrics: Metrics;
  audits: AuditProposals["audits"];
  auditsEnabled: boolean;
  proposalsLink: ReactNode;
}) {
  const results = reviewResultsTable(metrics);
  const noAudits = auditsEmptyText({
    enabled: auditsEnabled,
    auditTotal: audits.total,
  });
  return (
    <div className="mt-9 grid gap-x-6 gap-y-9 @3xl:grid-cols-2">
      <div className="min-w-0 @3xl:col-span-2">
        <ChangeSection metrics={metrics} />
      </div>
      <BoxedSection title={results.title}>
        <CompareTableView table={results} dense />
      </BoxedSection>
      <div className="grid min-w-0 content-start gap-y-9">
        <BoxedSection title="指摘のその後">
          <BoxedRows rows={findingFollowUpRows(metrics.reviews)} />
        </BoxedSection>
        <BoxedSection title="見逃し" action={() => proposalsLink}>
          <BoxedRows rows={missedRows(metrics, audits)} />
          {noAudits !== undefined && <BoxNote text={noAudits} />}
        </BoxedSection>
      </div>
    </div>
  );
}

// 分け方の選びは、この部品の状態で持つ。期間を替えても残り、タブを移ると先頭に戻る。URL には書かない(大きな数字の選びと同じ)。
function ChangeSection({ metrics }: { metrics: Metrics }) {
  const [split, setSplit] = useState<ChangeSplit>("size");
  const { table, note } = changeBreakdown(metrics, split);
  return (
    <BoxedSection
      title={table.title}
      action={(headingId) => (
        <SegmentedChoice
          options={CHANGE_SPLIT_OPTIONS}
          value={split}
          onValueChange={changeSplitHandler(setSplit)}
          labelledBy={headingId}
        />
      )}
    >
      <CompareTableView table={table} />
      {note !== undefined && <BoxNote text={note} />}
    </BoxedSection>
  );
}
