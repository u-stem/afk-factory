import { judgeAuditRequest } from "@/server/application/judge-audit-request";
import {
  prepareMergedAuditItem,
  writeMergedAuditItem,
} from "@/server/application/merged-audit-item";
import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { MergedAuditStore } from "@/server/application/ports/merged-audit-store";
import type { PostMergeWatchStore } from "@/server/application/ports/post-merge-watch-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";

/**
 * 監査を頼む操作を断った理由。
 *
 * - `not_found`: タスクがない(削除したタスクを含む)
 * - `not_auditable`: 完了でない、またはマージされて完了した PR を持たない
 * - `already_audited`: その PR の監査を、もう足してある
 * - `repository_not_registered`: PR のリポジトリが、生きているプロダクトの、ちょうど1つのリポジトリに当たらない
 * - `records_unreadable`: 監査の頼みに添える記録を読めないか、作ったタスクが決まりに合わない。何も書いていない
 */
type RequestMergedAuditResult =
  | {
      readonly ok: true;
      /** 足した監査のタスク。 */
      readonly item: { readonly id: string; readonly number: number };
    }
  | {
      readonly ok: false;
      readonly reason:
        | "not_found"
        | "not_auditable"
        | "already_audited"
        | "repository_not_registered"
        | "records_unreadable";
    };

export type RequestMergedAudit = (id: string) => RequestMergedAuditResult;

/**
 * 人が、完了したタスクの PR の監査を頼むユースケースを作る。
 *
 * 見直すのは、タスクの、いちばん新しいマージの実行の PR である。
 * 足すのは、ファクトリーが足す監査と同じ、ふつうの調査のタスクである(追加元は `audit`、状態は着手待ち、足す理由は `manual`)。
 * 文と置き場所の決まりは、ファクトリーが足す監査と同じ部品を使う(`prepareMergedAuditItem`)。
 * 頼めるかは、保存した記録だけで決める(`judgeAuditRequest`)。外れたら、何も書かない。
 *
 * 設定の「マージした PR の監査」、期間、終わっていない監査の数、抜き取りの1日の数は、見ない。人が押したことが、この1件の同意だからである。
 * 足した監査は、終わるまでは、ファクトリーが足す監査にとって、終わっていない監査として数える。
 * 着手は、調査の着手の決まりに従い、自動進行が入っていなければ始まらない。GitHub には何も書かず、この呼び出しではエージェントを起こさない。
 * 読み直しから書き込みまで、await を挟まない。保存先は同期で、サーバーは1つのプロセスなので、同時の呼び出しも1つずつ通る。
 *
 * @param deps タスク、実行の記録、プロダクト、監査の保存先、改善案の台帳、時刻と ID の ports。
 * @returns タスクの ID を受けて、足した監査のタスクか、断った理由を返す関数。
 */
export function createRequestMergedAudit(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly postMerge: Pick<PostMergeWatchStore, "findRecord">;
  readonly products: Pick<
    ProductRepository,
    "findById" | "listRegisteredRepositories"
  >;
  readonly audits: Pick<
    MergedAuditStore,
    "findCandidate" | "readEvidence" | "add"
  >;
  /** 監査の頼みに載せる、いまある改善案を読む。 */
  readonly proposals: Pick<AuditProposalStore, "known">;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}): RequestMergedAudit {
  const assembler = createWorkItemAssembler(deps);

  return (id) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const judged = judgeAuditRequest(item, deps.postMerge.findRecord(id), deps);
    if (judged.kind === "audited") {
      return { ok: false, reason: "already_audited" };
    }
    if (judged.kind === "refused") return { ok: false, reason: judged.reason };
    const prepared = prepareMergedAuditItem(
      { ...deps, assembler },
      judged.choice,
    );
    if (prepared.kind !== "ready") {
      return { ok: false, reason: "records_unreadable" };
    }
    const written = writeMergedAuditItem(
      { ...deps, assembler },
      {
        fields: prepared.fields,
        choice: judged.choice,
        reason: { basis: "manual" },
      },
    );
    // 人が頼んだ監査(`manual`)を断る理由は、同じ PR の監査が先に足されたことだけである。
    if (!written.added) return { ok: false, reason: "already_audited" };
    const created = deps.workItems.findById(written.id);
    if (created === undefined) {
      throw new Error(`Added audit item ${written.id} could not be read back`);
    }
    return { ok: true, item: { id: created.id, number: created.number } };
  };
}
