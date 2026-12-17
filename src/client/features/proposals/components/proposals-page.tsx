import { useRef } from "react";

import { Page } from "@/client/components/page";
import { Phrases } from "@/client/components/phrases";
import {
  CollapsedProposals,
  ProposalList,
} from "@/client/features/proposals/components/proposal-list";
import { useAuditFocusAfterMove } from "@/client/features/proposals/hooks/use-audit-focus";
import { proposalsModel } from "@/client/features/proposals/lib/audit-view";
import type { AuditProposal } from "@/shared/api-types";

/**
 * 改善の案の画面。監査が挙げた案を、すべての期間について並べる。
 *
 * 期間の選択欄は置かない。何を並べるかは、`proposalsModel` が決める。ここは、決まったものを並べるだけである。
 * 行が別の区画へ移った後の、フォーカスの移し先は、`useAuditFocusAfterMove` が決める。
 *
 * @param props.proposals すべての期間の案。サーバーが返した順。
 * @param props.enabled 設定の「マージした PR の監査」が入か。切のときの空の文を決める。
 * @param props.now 今の時刻。年を書くかを決めるのに使う。
 */
export function ProposalsPage({
  proposals,
  enabled,
  now,
}: {
  proposals: readonly AuditProposal[];
  enabled: boolean;
  now: Date;
}) {
  const model = proposalsModel({ proposals, enabled });
  const root = useRef<HTMLDivElement>(null);
  useAuditFocusAfterMove(proposals, root);
  return (
    <Page title="改善の案">
      {/* 見出しから一覧までを、統計のタブの本文と同じ広さにし、一覧の上に線を引く。 */}
      <div ref={root} className="mt-9 border-t border-border">
        {model.emptyText !== undefined ? (
          <p className="pt-8 pb-4 text-center text-sm text-pretty text-muted-foreground">
            <Phrases text={model.emptyText} />
          </p>
        ) : (
          <>
            {model.showLive && (
              <ProposalList proposals={model.live} now={now} section="live" />
            )}
            {model.collapsed.map((group) => (
              <CollapsedProposals
                key={group.section}
                section={group.section}
                heading={group.heading}
                proposals={group.proposals}
                now={now}
                separated={group.separated}
              />
            ))}
          </>
        )}
      </div>
    </Page>
  );
}
