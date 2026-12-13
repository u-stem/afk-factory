import type { IssueIntakeStore } from "@/server/application/ports/issue-intake-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

type AcknowledgeIssueChangesResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

export type AcknowledgeIssueChanges = (
  id: string,
) => AcknowledgeIssueChangesResult;

/**
 * 元の Issue の変化(本文の編集とコメントの追加)を、人が確認済みにするユースケースを作る。
 *
 * 知らせている変化を消し、見張りの起点を、その変化のいちばん新しい時刻に進める(`IssueIntakeStore.acknowledgeChanges`)。
 * 知らせている変化がなければ、何も変えずに成功を返す。Issue から足した項目でなくても、同じである。
 * 作業項目の説明も、Issue の中身も、書き換えない。取り込むかは、利用者が決める。
 *
 * @param deps 作業項目の保存先と、Issue の扱いの保存先。
 * @returns 項目がなければ `not_found` を、確認済みにしたか、知らせがなければ成功を返す関数。
 */
export function createAcknowledgeIssueChanges(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly issues: Pick<IssueIntakeStore, "acknowledgeChanges">;
}): AcknowledgeIssueChanges {
  return (id) => {
    if (deps.workItems.findById(id) === undefined) {
      return { ok: false, reason: "not_found" };
    }
    deps.issues.acknowledgeChanges(id);
    return { ok: true };
  };
}
