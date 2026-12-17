import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";

export type GetOpenAuditProposalCount = () => number;

/**
 * 扱いが `open` の、改善の案の数を返すユースケースを作る。サイドバーの数に使う。
 *
 * 一覧(`GetAuditProposals`)が見せる案だけを数える。一覧と数が食い違わないようにするため。
 * 読むだけで、何も書かず、作業項目も作らない。
 *
 * @param deps 案の台帳を読む ports(`proposals`)。
 * @returns 未決の案の数を返す関数。
 */
export function createGetOpenAuditProposalCount(deps: {
  readonly proposals: Pick<AuditProposalStore, "openCount">;
}): GetOpenAuditProposalCount {
  return () => deps.proposals.openCount();
}
