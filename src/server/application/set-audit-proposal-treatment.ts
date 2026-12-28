import { resolveAuditItemDestination } from "@/server/application/audit-item-destination";
import type { GetAuditProposalDraft } from "@/server/application/get-audit-proposal-draft";
import type { AuditProposalLinkStore } from "@/server/application/ports/audit-proposal-link-store";
import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import {
  type AuditProposalTreatment,
  isEntrusted,
} from "@/server/domain/audit-proposal";
import type { FieldError } from "@/server/domain/validation";
import type { WorkItemSource } from "@/server/domain/work-item";

/** 作ったタスク。画面と CLI が、タスクを開くのに使う。 */
type CreatedWorkItem = { readonly id: string; readonly number: number };

type SetAuditProposalTreatmentResult =
  | {
      readonly ok: true;
      /** 扱いを変えるときに作ったタスク。作らなかったときは undefined。 */
      readonly workItem: CreatedWorkItem | undefined;
    }
  | { readonly ok: false; readonly reason: "not_found" }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly FieldError[];
    };

/** 扱いを変える入口。作るタスクの追加元になる。人の入口だけである(MCP の入口は、扱いを変えられない)。 */
type TreatmentEntry = {
  readonly source: Extract<WorkItemSource, "ui" | "cli">;
};

export type SetAuditProposalTreatment = (
  number: number,
  treatment: AuditProposalTreatment,
  entry: TreatmentEntry,
) => SetAuditProposalTreatmentResult;

/**
 * 監査の改善案の扱いを、人が選んで変えるユースケースを作る。
 *
 * 変えるのは、案の扱いだけである。題と、数えた記録は、変えない。
 * 見送った案(`dismissed`)は、監査の頼みの文の一覧に載らず、同じ題が挙がっても、回数だけが増える。
 * 対応する案(`accepted`)は、一覧に優先して載り、観点の見出しの中で先頭に並ぶ。どちらも、頼みの文を作るときに決まる(`selectProposalsForPrompt`)。
 * 今の扱いと同じ扱いを選んでも、成功する。
 * 人が選ぶ操作で、MCP の入口には渡さない(docs/development/entries.md)。
 *
 * 「対応する」を選んだときは、次の3つがそろえば、タスクも足す。
 * - 設定の行き先(`auditItemDestination`)が、いま使える(`resolveAuditItemDestination`)
 * - 案に、いま任せているタスクがない(`isEntrusted`)。直した後にまた挙がった案では、完了したタスクは数えない
 * - 案の下書き(`GetAuditProposalDraft`)が、タスクの決まりに合う
 * 足すタスクは、種別が chore、状態が着手待ちで、プロダクトとリポジトリは行き先である。タイトルと説明は、案の下書きである。
 * 扱いを書く、結んだタスクを確かめる、タスクと結びを書く、は1つのトランザクションで行う。
 * 「対応する」から未決に戻して、また「対応する」にしても、任せているタスクがあれば、重ねて足さない。
 * タスクが決まりに合わなければ、扱いを変えずに、理由を返す。
 * 扱いを「対応する」から変えても、足したタスクは、消さず、中止にもしない。
 *
 * @param deps 案の台帳(`proposals`)、案との結びの保存先(`links`)、案の下書き(`draft`)、設定(`settings`)、プロダクトの保存先(`products`)、時刻と ID の ports、タスクを足したときの知らせ(`onJudgementWaiting`)。
 * @returns 案の番号と新しい扱いと入口を受け取り、案がなければ `not_found`、タスクが決まりに合わなければ `invalid` を返す関数。成功したときは、足したタスクを返す。
 */
export function createSetAuditProposalTreatment(deps: {
  readonly proposals: Pick<AuditProposalStore, "link" | "setTreatment">;
  readonly links: Pick<AuditProposalLinkStore, "acceptWithWorkItem">;
  readonly draft: GetAuditProposalDraft;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly products: Pick<ProductRepository, "findById">;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  /** タスクを足したときに呼ぶ。足したタスクは、誰もパターンを選んでいないので、判断を急がせる。省くと、呼ばない。 */
  readonly onJudgementWaiting?: () => void;
}): SetAuditProposalTreatment {
  const assembler = createWorkItemAssembler(deps);

  // 扱いだけを変える。
  function setOnly(
    number: number,
    treatment: AuditProposalTreatment,
  ): SetAuditProposalTreatmentResult {
    return deps.proposals.setTreatment({ number, treatment })
      ? { ok: true, workItem: undefined }
      : { ok: false, reason: "not_found" };
  }

  return (number, treatment, entry) => {
    if (treatment !== "accepted") return setOnly(number, treatment);
    // 読んでから書くまでに、await はない。プロダクトは、確かめてから書くまでに消されない。
    const destination = resolveAuditItemDestination(
      deps.settings.get().auditItemDestination,
      deps.products,
    );
    // 行き先がなければ、作らない。人が、案の詳細から足す。任せているタスクがあれば、足さない。
    // タスクの確かめは、トランザクションの中でもう一度行う。ここの確かめは、下書きを作る手間を省くためである。
    if (destination === undefined || isEntrusted(deps.proposals.link(number))) {
      return setOnly(number, treatment);
    }
    const draft = deps.draft(number);
    if (!draft.ok) return { ok: false, reason: draft.reason };
    // 決まりに合うかを、書く前に確かめる。合わなければ、扱いも変えない。
    const fields = assembler.validate({
      title: draft.value.title,
      kind: "chore",
      description: draft.value.description,
      productId: destination.productId,
      repository: destination.repository,
    });
    if (!fields.ok) {
      return { ok: false, reason: "invalid", errors: fields.errors };
    }
    const item = assembler.assemble(fields.value, {
      source: entry.source,
      status: "todo",
    });
    const result = deps.links.acceptWithWorkItem({
      item,
      proposalNumber: number,
    });
    switch (result.kind) {
      case "not_found":
        return { ok: false, reason: "not_found" };
      case "already_linked":
        return { ok: true, workItem: undefined };
      case "created":
        deps.onJudgementWaiting?.();
        return {
          ok: true,
          workItem: { id: item.id, number: result.number },
        };
    }
  };
}
