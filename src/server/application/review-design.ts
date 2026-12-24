import { findCurrentDesignOfFlow } from "@/server/application/gate-document-records";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { Run } from "@/server/application/ports/run-repository";
import {
  findSplitParentRecords,
  type SplitParentDeps,
} from "@/server/application/split-parent-records";
import type { Design } from "@/server/domain/design";
import type { DesignSectionKind } from "@/server/domain/design-sections";
import type { ReviewDesign } from "@/server/domain/origin-request";
import { workTreeOwnerId } from "@/server/domain/run";

const kindsOf = (design: Design): readonly DesignSectionKind[] =>
  (design.details?.sections ?? []).map(({ kind }) => kind);

/**
 * 変更をレビューするときに照らす設計を読む。
 *
 * 自分の流れの設計があれば、それを使う。人が承認していない設計でも、実装が従った計画なので渡す。
 * なければ、設計で分けたサブ項目なら、親の設計を使う。当てはまる節は、分ける案がこのサブ項目に割り当てたものである。
 * 割り当てを持たない前の案では、親の設計の節がすべて当てはまるとみなす。実装への渡し方(`parentPlan`)と同じである。
 *
 * @param deps 分割、実行、要件、設計の保存先。
 * @param run PR を作った実行。
 * @param itemId 作業項目の ID。
 * @returns 設計と、当てはまる節。設計がなければ null。
 */
export function reviewDesignOf(
  deps: SplitParentDeps & {
    readonly runDesigns: Pick<
      RunDesignRepository,
      "findByRun" | "findLatestOfFlow"
    >;
  },
  run: Run,
  itemId: string,
): ReviewDesign | null {
  const own = findCurrentDesignOfFlow(deps, workTreeOwnerId(run));
  if (own !== undefined) {
    return { design: own, sections: kindsOf(own), shared: false };
  }
  const parent = findSplitParentRecords(deps, itemId);
  return parent.state === "found"
    ? {
        design: parent.design,
        sections: parent.child.sections ?? kindsOf(parent.design),
        shared: true,
      }
    : null;
}
