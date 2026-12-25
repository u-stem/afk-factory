import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { MergedAuditStore } from "@/server/application/ports/merged-audit-store";
import type { WorkItemAssembler } from "@/server/application/work-item-assembler";
import {
  type AuditChoice,
  type AuditReason,
  mergedAuditText,
} from "@/server/domain/merged-audit";
import type { ValidWorkItemInput } from "@/server/domain/work-item";

/** `prepareMergedAuditItem` の答え。 */
export type PreparedMergedAudit =
  | { readonly kind: "ready"; readonly fields: ValidWorkItemInput }
  | { readonly kind: "unreadable" }
  | { readonly kind: "unplaceable" };

/**
 * 監査の作業項目の入力を作る。ファクトリーが足す監査と、人が頼む監査が、同じ文と同じ決まりで足すための部分である。
 *
 * 記録を読み(`readEvidence`)、決まった文のタイトルと説明を、いまある改善案を添えて作り(`mergedAuditText`)、作業項目の決まりに合うかを、画面や MCP の入口と同じ道具で確かめる。
 * 項目は作らない。ID は、説明の区切りの名前にだけ使う。
 *
 * @param deps 記録を読む保存先、改善案の台帳、作業項目の決まりを確かめる道具、ID の ports。
 * @param choice 見直す PR と、足す先。
 * @returns 足せる入力(`ready`)。記録を読めなければ `unreadable`、作業項目の決まりに合わなければ `unplaceable`。
 */
export function prepareMergedAuditItem(
  deps: {
    readonly assembler: Pick<WorkItemAssembler, "validate">;
    readonly audits: Pick<MergedAuditStore, "readEvidence">;
    readonly proposals: Pick<AuditProposalStore, "known">;
    readonly idGenerator: IdGenerator;
  },
  choice: AuditChoice,
): PreparedMergedAudit {
  const evidence = deps.audits.readEvidence(choice.candidate);
  if (evidence === undefined) return { kind: "unreadable" };
  const fields = deps.assembler.validate(
    {
      ...mergedAuditText(
        {
          candidate: choice.candidate,
          evidence,
          repository: choice.repository,
          proposals: deps.proposals.known(),
        },
        () => deps.idGenerator.generate(),
      ),
      kind: "investigation",
      productId: choice.productId,
      repository: choice.repository,
    },
    ["investigation"],
  );
  return fields.ok
    ? { kind: "ready", fields: fields.value }
    : { kind: "unplaceable" };
}

/**
 * 監査の作業項目(種別は調査、状態は着手待ち、追加元は `audit`)と、見直す PR の記録を、1つのトランザクションで書く。
 *
 * @param deps 作業項目を作る道具と、監査の保存先。
 * @param input `fields` は `prepareMergedAuditItem` が返した入力。`choice` は見直す PR。`reason` は足す理由と、掛ける上限。
 * @returns 作った項目の ID と、足したか。足してはいけない状態に変わっていたときは、何も書かずに `added` が false(`MergedAuditStore.add`)。
 */
export function writeMergedAuditItem(
  deps: {
    readonly assembler: Pick<WorkItemAssembler, "assemble">;
    readonly audits: Pick<MergedAuditStore, "add">;
  },
  input: {
    readonly fields: ValidWorkItemInput;
    readonly choice: AuditChoice;
    readonly reason: AuditReason;
  },
): { readonly id: string; readonly added: boolean } {
  const item = deps.assembler.assemble(input.fields, {
    source: "audit",
    status: "todo",
  });
  const added = deps.audits.add({
    item,
    audit: {
      runId: input.choice.candidate.runId,
      mergeCommitSha: input.choice.candidate.mergeCommitSha,
      reason: input.reason,
    },
  });
  return { id: item.id, added };
}
