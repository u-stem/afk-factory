import { Phrases } from "@/client/components/phrases";
import { DetailRows } from "@/client/features/stats/components/stat-details";
import { StatsSection } from "@/client/features/stats/components/stats-section";
import { auditTabModel } from "@/client/features/stats/lib/audit-counts";
import type { AuditProposals } from "@/shared/api-types";

/**
 * 「監査」のタブの本文。期間の監査の数を並べる。
 *
 * 何を並べるかは、`auditTabModel` が決める。ここは、決まったものを並べるだけである。
 * 改善の案の一覧は、期間で絞らない別の画面にある(`features/proposals`)。
 * 最初の節の上の余白(`mt-9`)は、枠(`StatsPage`)の余白が取っているので、重ねない。
 *
 * @param props.audits 期間の監査の数。
 * @param props.enabled 設定の「マージした PR の監査」が入か。切のときの空の文を決める。
 */
export function AuditTab({
  audits,
  enabled,
}: {
  audits: AuditProposals["audits"];
  enabled: boolean;
}) {
  const model = auditTabModel({ audits, enabled });
  return (
    // 広い幅では、明細の1列と同じ幅にする。名前と値が、画面の端まで離れないようにするため。
    <StatsSection
      title={model.counts.title}
      className="mt-0 @3xl:w-[calc(50%-1.5rem)]"
    >
      <DetailRows rows={model.counts.rows} />
      {model.emptyText !== undefined && (
        <p className="pt-3 text-[13px] text-pretty text-muted-foreground">
          <Phrases text={model.emptyText} />
        </p>
      )}
    </StatsSection>
  );
}
