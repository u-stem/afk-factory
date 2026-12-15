import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import type { AuditProposalTreatment } from "@/server/domain/audit-proposal";

type SetAuditProposalTreatmentResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

export type SetAuditProposalTreatment = (
  number: number,
  treatment: AuditProposalTreatment,
) => SetAuditProposalTreatmentResult;

/**
 * 監査の改善の案の扱いを、人が選んで変えるユースケースを作る。
 *
 * 変えるのは、案の扱いだけである。題と、数えた記録は、変えない。
 * 見送った案(`dismissed`)は、監査の頼みの文の一覧に載らず、同じ題が挙がっても、回数だけが増える。
 * 対応する案(`accepted`)は、一覧の先頭に載る。どちらも、頼みの文を作るときに決まる(`selectProposalsForPrompt`)。
 * 今の扱いと同じ扱いを選んでも、成功する。
 * 人が選ぶ操作で、MCP の入口には渡さない(docs/development/entries.md)。
 *
 * @param deps 案の台帳(`proposals`)。
 * @returns 案の番号と新しい扱いを受け取り、案がなければ `not_found` を返す関数。
 */
export function createSetAuditProposalTreatment(deps: {
  readonly proposals: Pick<AuditProposalStore, "setTreatment">;
}): SetAuditProposalTreatment {
  return (number, treatment) =>
    deps.proposals.setTreatment({ number, treatment })
      ? { ok: true }
      : { ok: false, reason: "not_found" };
}
