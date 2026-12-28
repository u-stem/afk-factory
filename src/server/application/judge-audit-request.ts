import type { MergedAuditStore } from "@/server/application/ports/merged-audit-store";
import type { PostMergeRecord } from "@/server/application/ports/post-merge-watch-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import { type AuditChoice, chooseAudits } from "@/server/domain/merged-audit";
import type { WorkItem } from "@/server/domain/work-item";

/**
 * タスクの PR の監査を、人が頼めるかの答え。
 *
 * - `requestable`: 頼める。`choice` は、見直す PR と足す先
 * - `audited`: もう監査を足してある。`workItemId` は、その監査のタスク。削除の印があっても、足したものとして数える
 * - `refused`: 頼めない。`not_auditable` は、マージされて完了した PR を持たない。`repository_not_registered` は、PR のリポジトリが、生きているプロダクトの、ちょうど1つのリポジトリに当たらない
 */
export type AuditRequestJudgement =
  | { readonly kind: "requestable"; readonly choice: AuditChoice }
  | { readonly kind: "audited"; readonly workItemId: string }
  | {
      readonly kind: "refused";
      readonly reason: "not_auditable" | "repository_not_registered";
    };

/**
 * タスクの PR の監査を、人が頼めるかを、保存した記録だけで決める。
 *
 * 見直す PR は、タスクの、いちばん新しいマージの実行の PR である(`PostMergeWatchStore.findRecord` の記録)。
 * 頼めるのは、タスクが完了で、その PR がマージされていて、まだ監査していないときだけである。削除の印のあるタスクかは、呼ぶ側が決める。
 * 設定の「マージした PR の監査」、期間、終わっていない監査の数、抜き取りの1日の数は、見ない。人が押したことが、この1件の同意だからである。
 * 足す先は、ファクトリーが足す監査と同じ決まり(`chooseAudits`)で決める。
 *
 * @param item タスク。PR を作ったタスク。
 * @param record タスクの、マージの後の記録(`PostMergeWatchStore.findRecord`)。マージを取り込んでいなければ null。
 * @param deps 監査の保存先、プロダクトの保存先。
 * @returns 頼めるか、もう監査してあるか、頼めない理由。
 */
export function judgeAuditRequest(
  item: Pick<WorkItem, "status">,
  record: PostMergeRecord | null,
  deps: {
    readonly audits: Pick<MergedAuditStore, "findCandidate">;
    readonly products: Pick<ProductRepository, "listRegisteredRepositories">;
  },
): AuditRequestJudgement {
  if (record === null) return { kind: "refused", reason: "not_auditable" };
  const found = deps.audits.findCandidate(record.runId);
  if (found.kind === "audited") {
    return { kind: "audited", workItemId: found.workItemId };
  }
  if (found.kind === "not_merged" || item.status !== "done") {
    return { kind: "refused", reason: "not_auditable" };
  }
  const [choice] = chooseAudits({
    candidates: [found.candidate],
    repositories: deps.products.listRegisteredRepositories(),
  });
  return choice === undefined
    ? { kind: "refused", reason: "repository_not_registered" }
    : { kind: "requestable", choice };
}
