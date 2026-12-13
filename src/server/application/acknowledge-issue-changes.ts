import type { IssueIntakeStore } from "@/server/application/ports/issue-intake-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

type AcknowledgeIssueChangesResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

export type AcknowledgeIssueChanges = (
  id: string,
  input: { readonly seenAt: Date },
) => AcknowledgeIssueChangesResult;

/**
 * 元の Issue の変化(本文の編集とコメントの追加)を、人が確認済みにするユースケースを作る。
 *
 * 人が見た変化のいちばん新しい時刻(`seenAt`)を受け取る。見張りの起点を、その時刻に進め(`IssueIntakeStore.acknowledgeChanges`)、
 * 見つけた変化が、それより先を含まなければ、消す。画面を開いてから後に見つけた変化を、見ないまま消さないためである。
 * 見ていない変化があるときは、消さずに残し、見張りの回をすぐ流すよう頼む(`requestRound`)。回が、新しい起点から数え直す。
 * 数え直すまでは、古い数が出ていてよい。
 * 知らせている変化がなければ、何も変えずに成功を返す。Issue から足した項目でなくても、同じである。
 * 作業項目の説明も、Issue の中身も、書き換えない。取り込むかは、利用者が決める。
 *
 * @param deps 作業項目の保存先と、Issue の扱いの保存先と、見張りの回をすぐ流すよう頼む関数。
 * @returns 項目がなければ `not_found` を、確認済みにしたか、知らせがなければ成功を返す関数。
 */
export function createAcknowledgeIssueChanges(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly issues: Pick<IssueIntakeStore, "acknowledgeChanges">;
  readonly requestRound: () => void;
}): AcknowledgeIssueChanges {
  return (id, input) => {
    if (deps.workItems.findById(id) === undefined) {
      return { ok: false, reason: "not_found" };
    }
    if (deps.issues.acknowledgeChanges(id, input.seenAt) === "kept") {
      deps.requestRound();
    }
    return { ok: true };
  };
}
