import { Phrases } from "@/client/components/phrases";
import { DetailRows } from "@/client/features/stats/components/stat-details";
import { StatsSection } from "@/client/features/stats/components/stats-section";
import { auditCountsModel } from "@/client/features/stats/lib/audit-counts";
import type { AuditProposals } from "@/shared/api-types";

/**
 * 期間の監査の数の節。「品質」のタブが、いちばん下に置く。
 *
 * 何を並べるかは、`auditCountsModel` が決める。ここは、決まったものを並べるだけである。
 * 提案の一覧は、期間で絞らない別の画面にある(`features/proposals`)。
 *
 * @param props.audits 期間の監査の数。
 * @param props.enabled 設定の「マージした PR の監査」が入か。切のときの空の文を決める。
 */
export function AuditCounts({
  audits,
  enabled,
}: {
  audits: AuditProposals["audits"];
  enabled: boolean;
}) {
  const model = auditCountsModel({ audits, enabled });
  return (
    // 広い幅では、明細の1列と同じ幅にする。名前と値が、画面の端まで離れないようにするため。
    <StatsSection
      title={model.counts.title}
      className="@3xl:w-[calc(50%-1.5rem)]"
    >
      <DetailRows rows={model.counts.rows} />
      {model.emptyText !== undefined && (
        <p className="pt-3 text-note text-pretty text-muted-foreground">
          <Phrases text={model.emptyText} />
        </p>
      )}
    </StatsSection>
  );
}
