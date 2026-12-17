import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import {
  auditProposalDraft,
  selectDraftSightings,
} from "@/server/domain/audit-proposal-draft";

type GetAuditProposalDraftResult =
  | {
      readonly ok: true;
      readonly value: {
        readonly title: string;
        readonly description: string;
      };
    }
  | { readonly ok: false; readonly reason: "not_found" };

export type GetAuditProposalDraft = (
  number: number,
) => GetAuditProposalDraftResult;

/**
 * 改善の案から、作業項目のタイトルと説明の下書きを作るユースケースを作る。
 *
 * 画面の「作業項目を足す」が、足すダイアログの初めの入力にする。読むだけで、何も書かず、作業項目も作らない。
 * 案を挙げた指摘の文は、監査の報告から読む。読めない指摘は、読めなかったことを下書きに書く。
 * 人の入口(画面)だけが呼ぶ。MCP の入口には渡さない(docs/development/entries.md)。
 *
 * @param deps 案の台帳を読む ports(`proposals`)。
 * @returns 案の番号を受け取り、下書きを返す関数。案がなければ `not_found` を返す。
 */
export function createGetAuditProposalDraft(deps: {
  readonly proposals: Pick<AuditProposalStore, "draftSource" | "findingTexts">;
}): GetAuditProposalDraft {
  return (number) => {
    const source = deps.proposals.draftSource(number);
    if (source === undefined) return { ok: false, reason: "not_found" };
    const selected = selectDraftSightings(source.sightings);
    const texts = deps.proposals.findingTexts(
      selected.map(({ workItemId, findingIndex, severity }) => ({
        workItemId,
        findingIndex,
        severity,
      })),
    );
    return {
      ok: true,
      value: auditProposalDraft({
        source,
        findings: selected.map((sighting, index) => ({
          sighting,
          text: texts[index],
        })),
      }),
    };
  };
}
