import { resolveAuditItemDestination } from "@/server/application/audit-item-destination";
import type { AuditProposalLinkStore } from "@/server/application/ports/audit-proposal-link-store";
import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import type { AuditProposalSource } from "@/server/domain/audit-proposal";
import {
  auditProposalDraft,
  selectDraftSightings,
} from "@/server/domain/audit-proposal-draft";
import { standingOf } from "@/server/domain/audit-proposal-standing";

/** 繰り返し挙がった提案から、直すタスクを足す。 */
export type AddProposalItems = () => void;

/**
 * 繰り返し挙がった提案から、ファクトリーを直すタスクを足すユースケースを作る。監査の報告を確定するたびに呼ぶ。
 *
 * すべての案を見て、足す番の案(`standingOf`)ごとに、タスクを1件足し、案に結ぶ。結んだ案は、そのタスクが完了して、また挙がるまで、足す番にならない。
 * タスクは、種別が改善で、着手待ちである。プロダクトとリポジトリは、設定の行き先にする。行き先がないか、使えなければ、何もしない。
 * 読んでから書くまでに、await はない。2つの監査が続けて終わっても、同じ案のタスクは重ならない。
 *
 * @param deps 案の台帳、結びの保存先、設定とプロダクトの保存先、時刻と ID の ports、タスクを足したときに呼ぶ関数、ログ。
 * @returns タスクを足す関数。タスクの決まりに合わない案は、足さずにログに残す。
 */
export function createAddProposalItems(deps: {
  readonly proposals: Pick<
    AuditProposalStore,
    "sources" | "fixes" | "findingTexts"
  >;
  readonly links: AuditProposalLinkStore;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly products: Pick<ProductRepository, "findById">;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  /** タスクを足したときに呼ぶ。パターンの判断と着手を急がせる。 */
  readonly onItemsAdded: () => void;
  readonly log: (message: string) => void;
}): AddProposalItems {
  const assembler = createWorkItemAssembler(deps);

  // 案を挙げた指摘の文と、前の対応を読んで、タスクのタイトルと説明にする。
  function draftOf(source: AuditProposalSource) {
    const selected = selectDraftSightings(source);
    const texts = deps.proposals.findingTexts(selected);
    return auditProposalDraft({
      source,
      findings: selected.map((sighting, index) => ({
        sighting,
        text: texts[index],
      })),
      fixes: deps.proposals.fixes(source.number),
    });
  }

  // 案1つから、タスクを足す。足したら true。
  function add(
    source: AuditProposalSource,
    place: { readonly productId: string; readonly repository: string },
  ): boolean {
    const fields = assembler.validate({
      ...draftOf(source),
      kind: "chore",
      productId: place.productId,
      repository: place.repository,
    });
    if (!fields.ok) {
      deps.log(`Added no work item for the audit proposal ${source.number}`);
      return false;
    }
    deps.links.addWorkItem({
      item: assembler.assemble(fields.value, {
        source: "audit_proposal",
        status: "todo",
      }),
      proposalNumber: source.number,
    });
    return true;
  }

  return () => {
    const destination = resolveAuditItemDestination(
      deps.settings.get().auditItemDestination,
      deps.products,
    );
    if (destination === undefined) return;
    const added = deps.proposals
      .sources()
      .filter((source) => standingOf(source).needsItem)
      .filter((source) => add(source, destination));
    if (added.length > 0) deps.onItemsAdded();
  };
}
