import type { AuditDefectFinding } from "@/server/domain/audit-attribution";
import type { AuditProposalTreatment } from "@/server/domain/audit-proposal";
import type { WorkItemStatus } from "@/server/domain/work-item";

/**
 * 記録した不具合1件。監査が見つけた、プロダクトのコードの不具合である。
 *
 * 扱いの語は、提案と同じである(`AuditProposalTreatment`)。`accepted` は、タスクにしたことを表す。
 */
export type AuditDefect = AuditDefectFinding & {
  /** 表示用の通し番号。1 から。 */
  readonly number: number;
  readonly treatment: AuditProposalTreatment;
  /** 報告が確定した時刻。 */
  readonly at: Date;
  /** 見つけた監査のタスク。 */
  readonly audit: { readonly id: string; readonly number: number };
  /** 見直した PR(`owner/name#N`)。PR を作った実行が、完全に消えていれば null。 */
  readonly pullRequest: string | null;
  /** 見直した PR を作ったタスクの ID。不具合の原因になる。実行が完全に消えていれば null。 */
  readonly originId: string | null;
  /** 不具合のあるプロダクト。未定か、消えていれば null。 */
  readonly product: { readonly id: string; readonly name: string } | null;
  /** 不具合のあるリポジトリ(`owner/name`)。未定なら null。 */
  readonly repository: string | null;
  /** 不具合から追加した、生きているタスク。なければ null。生きているとは、削除の印がなく、中止でもないこと。 */
  readonly workItem: {
    readonly id: string;
    readonly number: number;
    readonly status: WorkItemStatus;
  } | null;
};
