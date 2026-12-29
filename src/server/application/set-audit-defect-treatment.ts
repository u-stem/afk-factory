import type { AuditDefectStore } from "@/server/application/ports/audit-defect-store";
import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import type { AuditDefect } from "@/server/domain/audit-defect";
import { auditDefectDraft } from "@/server/domain/audit-defect-draft";
import type { AuditProposalTreatment } from "@/server/domain/audit-proposal";
import type { FieldError } from "@/server/domain/validation";
import { flowOf } from "@/server/domain/work-item";

type SetAuditDefectTreatmentResult =
  | {
      readonly ok: true;
      /** 扱いを変えるときに追加したタスク。追加しなかったときは undefined。 */
      readonly workItem:
        { readonly id: string; readonly number: number } | undefined;
    }
  | { readonly ok: false; readonly reason: "not_found" }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly FieldError[];
    };

export type SetAuditDefectTreatment = (
  number: number,
  treatment: AuditProposalTreatment,
) => SetAuditDefectTreatmentResult;

/**
 * 監査が見つけた不具合の扱いを、人が選んで変えるユースケースを作る。
 *
 * 「タスクにする」(`accepted`)を選んだときは、種別が不具合で、着手待ちのタスクを追加する。
 * プロダクトとリポジトリは、監査のタスクと同じである。原因のタスクは、見直した PR を作ったタスクにする。
 * 生きているタスクがもうあれば、重ねて追加しない。
 * タスクが決まりに合わなければ、扱いを変えずに、理由を返す。
 * 扱いを `accepted` から変えても、追加したタスクは、消さず、中止にもしない。
 * 人が選ぶ操作で、画面だけが呼ぶ。MCP の入口には渡さない(docs/development/entries.md)。
 *
 * @param deps 不具合の保存先(`defects`)、原因のタスクを引く保存先(`repository`)、プロダクトの保存先(`products`)、時刻と ID の ports、タスクを追加したときの知らせ(`onJudgementWaiting`)。
 * @returns 不具合の番号と新しい扱いを受け取り、不具合がなければ `not_found`、タスクが決まりに合わなければ `invalid` を返す関数。
 */
export function createSetAuditDefectTreatment(deps: {
  readonly defects: Pick<
    AuditDefectStore,
    "find" | "setTreatment" | "acceptWithWorkItem"
  >;
  readonly repository: Pick<WorkItemRepository, "findById">;
  readonly products: Pick<ProductRepository, "findById">;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  /** タスクを追加したときに呼ぶ。追加したタスクは、誰もパターンを選んでいないので、判断を急がせる。 */
  readonly onJudgementWaiting: () => void;
}): SetAuditDefectTreatment {
  const assembler = createWorkItemAssembler(deps);

  // 原因にできるタスクの ID。削除されたか、PR を作らない流れのタスクは、原因にできないので null。
  function causeOf(originId: string | null): string | null {
    if (originId === null) return null;
    const origin = deps.repository.findById(originId);
    return origin !== undefined && flowOf(origin.kind) === "implementation"
      ? originId
      : null;
  }

  // 監査の後に、プロダクトから外れたリポジトリは選べない。空にして、人に選ばせる。
  function repositoryOf({ product, repository }: AuditDefect): string | null {
    const registered =
      product === null
        ? []
        : (deps.products.findById(product.id)?.repositories ?? []);
    return registered.some(({ fullName }) => fullName === repository)
      ? repository
      : null;
  }

  function accept(defect: AuditDefect): SetAuditDefectTreatmentResult {
    // 決まりに合うかを、書く前に確かめる。合わなければ、扱いも変えない。
    const fields = assembler.validate({
      ...auditDefectDraft(defect),
      kind: "bug",
      productId: defect.product?.id ?? null,
      repository: repositoryOf(defect),
      causedBy: causeOf(defect.originId),
    });
    if (!fields.ok) {
      return { ok: false, reason: "invalid", errors: fields.errors };
    }
    const item = assembler.assemble(fields.value, {
      source: "ui",
      status: "todo",
    });
    const result = deps.defects.acceptWithWorkItem({
      item,
      number: defect.number,
    });
    switch (result.kind) {
      case "not_found":
        return { ok: false, reason: "not_found" };
      case "already_linked":
        return { ok: true, workItem: undefined };
      case "created":
        deps.onJudgementWaiting();
        return { ok: true, workItem: { id: item.id, number: result.number } };
    }
  }

  return (number, treatment) => {
    const defect = deps.defects.find(number);
    if (defect === undefined) return { ok: false, reason: "not_found" };
    // 生きているタスクがあれば、扱いだけを変える。下書きを作る手間を省くためで、書くときにも確かめる。
    if (treatment === "accepted" && defect.workItem === null) {
      return accept(defect);
    }
    return deps.defects.setTreatment({ number, treatment })
      ? { ok: true, workItem: undefined }
      : { ok: false, reason: "not_found" };
  };
}
