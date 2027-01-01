import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { MergedAuditStore } from "@/server/application/ports/merged-audit-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import type { AuditDefectFinding } from "@/server/domain/audit-attribution";
import { auditDefectDraft } from "@/server/domain/audit-defect-draft";
import {
  flowOf,
  type NewWorkItem,
  type WorkItem,
} from "@/server/domain/work-item";

/** 監査が見つけた不具合から作った、直すタスク。 */
export type DefectItems = {
  /** 足すタスク。不具合の並びのまま。 */
  readonly items: readonly NewWorkItem[];
  /** タスクにできなかった不具合の数。 */
  readonly left: number;
};

/** 監査のタスクと、見つけた不具合から、直すタスクを作る。保存はしない。 */
export type MakeDefectItems = (
  audit: Pick<WorkItem, "id" | "number" | "productId" | "repository">,
  defects: readonly AuditDefectFinding[],
) => DefectItems;

/**
 * 監査が見つけた不具合から、直すタスクを作る関数を作る。
 *
 * タスクは、種別が不具合で、着手待ちである。プロダクトとリポジトリは、監査のタスクと同じにする。
 * 原因のタスクは、監査が見直した PR を作ったタスクにする。
 * 保存はしない。監査の報告を確定するのと同じトランザクションで、呼ぶ側が書く(`StatusChange` の `addedItems`)。
 *
 * @param deps 監査が見直した PR の記録、原因のタスクを引く保存先、プロダクトの保存先、時刻と ID の ports。
 * @returns 監査のタスクと不具合を受け取る関数。タスクの決まりに合わない不具合(プロダクトが削除されたときなど)は、作らずに数える。
 */
export function createMakeDefectItems(deps: {
  readonly audits: Pick<MergedAuditStore, "findAudited">;
  readonly repository: Pick<WorkItemRepository, "findById">;
  readonly products: Pick<ProductRepository, "findById">;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}): MakeDefectItems {
  const assembler = createWorkItemAssembler(deps);

  // 原因にできるタスクの ID。削除されたか、PR を作らない流れのタスクは、原因にできないので null。
  function causeOf(originId: string | undefined): string | null {
    const origin =
      originId === undefined ? undefined : deps.repository.findById(originId);
    return origin !== undefined && flowOf(origin.kind) === "implementation"
      ? origin.id
      : null;
  }

  // 監査の間に、プロダクトから外れたリポジトリは選べない。空にして、人に選ばせる。
  function repositoryOf(
    productId: string | null,
    repository: string | null,
  ): string | null {
    const registered =
      productId === null
        ? []
        : (deps.products.findById(productId)?.repositories ?? []);
    return registered.some(({ fullName }) => fullName === repository)
      ? repository
      : null;
  }

  return (audit, defects) => {
    const audited = deps.audits.findAudited(audit.id);
    const pullRequest = audited?.pullRequest ?? null;
    const place = {
      productId: audit.productId,
      repository: repositoryOf(audit.productId, audit.repository),
      causedBy: causeOf(audited?.workItemId),
    };
    const items = defects.flatMap((defect) => {
      const fields = assembler.validate({
        ...auditDefectDraft(defect, {
          auditNumber: audit.number,
          pullRequest:
            pullRequest === null
              ? null
              : `${pullRequest.repository}#${pullRequest.number}`,
        }),
        ...place,
        kind: "bug",
      });
      return fields.ok
        ? [
            assembler.assemble(fields.value, {
              source: "audit_defect",
              status: "todo",
            }),
          ]
        : [];
    });
    return { items, left: defects.length - items.length };
  };
}
