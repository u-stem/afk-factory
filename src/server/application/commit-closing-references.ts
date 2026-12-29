import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { IssueIntakeStore } from "@/server/application/ports/issue-intake-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import {
  type ClosedIssue,
  type CommitClosingRead,
  commitClosingReferences,
  factoryClosedIssue,
} from "@/server/domain/closing-reference";
import type { RepositoryOwner } from "@/server/domain/repository-identity";

/** 閉じる語を調べるのに使う、元の Issue を読む保存先と、分けたサブタスクの親を読む保存先と、リポジトリの行を読む保存先と、git。 */
export type ClosingDeps = {
  readonly issues: Pick<IssueIntakeStore, "findByWorkItem">;
  readonly splits: Pick<WorkItemSplitRepository, "findParentOf">;
  readonly products: Pick<ProductRepository, "findRepository">;
  readonly git: Pick<GitWorkspace, "commitsBetween">;
};

/**
 * タスクの元の Issue と、PR を作るリポジトリを読む。
 *
 * PR のリポジトリの ID は、プロダクトに登録した行から読む。ID を持たない行は、名前で見分ける(`factoryClosedIssue`)。
 * タスクに元の Issue がなく、設計で分けたサブタスクなら、親の元の Issue を、閉じない(`closes` が false)で返す。
 * サブタスクの PR は、親の Issue を参照するだけで閉じない。親の Issue は、サブタスクがすべて完了したときに、ファクトリーが閉じる。
 *
 * @param deps 元の Issue と、分けたサブタスクの親と、リポジトリの行を読む保存先。
 * @param run タスクの ID と、PR を作るリポジトリの名前。
 * @param productId タスクが今使うプロダクトの ID。決まっていなければ null。
 * @returns Issue から足したタスクか、Issue から足した親のサブタスクなら、その Issue と PR のリポジトリと、閉じるか。そうでなければ undefined。
 */
export function closingTarget(
  deps: Pick<ClosingDeps, "issues" | "splits" | "products">,
  run: { readonly workItemId: string; readonly repository: string },
  productId: string | null,
):
  | {
      readonly issue: ClosedIssue;
      readonly pullRequest: RepositoryOwner;
      readonly closes: boolean;
    }
  | undefined {
  const own = deps.issues.findByWorkItem(run.workItemId);
  const parentId =
    own === undefined ? deps.splits.findParentOf(run.workItemId) : undefined;
  const issue =
    own ??
    (parentId === undefined ? undefined : deps.issues.findByWorkItem(parentId));
  if (issue === undefined) return undefined;
  const row =
    productId === null
      ? undefined
      : deps.products.findRepository(productId, run.repository);
  return {
    issue,
    pullRequest: { githubId: row?.githubId ?? null, fullName: run.repository },
    closes: own !== undefined,
  };
}

/**
 * PR に入るコミットのメッセージのうち、閉じる語に続く参照を読む。
 *
 * 読む形と、読む長さの上限は、`commitClosingReferences` にある。
 * メッセージは書き換えない。マージで Issue が閉じることを、注意が必要な変更の印にして見せるために読む(`reviewFlags`)。
 * 範囲は、`from` の後から `to` まで。コミットは、SHA から参照のない一時のリポジトリで読む(`commitsBetween`)。
 * ファクトリーが PR の本文で閉じる Issue は、閉じるのが決まりなので、数えない。
 *
 * @param deps 元の Issue と、リポジトリの行を読む保存先と、git。
 * @param run タスクの ID と、PR を作るリポジトリの名前。
 * @param productId タスクが今使うプロダクトの ID。決まっていなければ null。
 * @param from 範囲の起点のコミット。含めない。PR ぜんたいの起点を渡す。
 * @param to 範囲の終わりのコミット。含める。
 * @returns 参照の表記(`#12`、`acme/api#3`。出てきた順)と、長すぎて最後まで読めなかったコミット。閉じる語がなければ、どちらも空。
 */
export async function readCommitClosingReferences(
  deps: ClosingDeps,
  run: { readonly workItemId: string; readonly repository: string },
  productId: string | null,
  from: string,
  to: string,
): Promise<CommitClosingRead> {
  return (await readCommitClosingReadings(deps, run, productId, from, to))
    .closing;
}

/**
 * PR に入るコミットのメッセージの閉じる語に続く参照を、ファクトリーの行が閉じるときと、閉じないときの2通りで読む。
 *
 * コミットは1回だけ読む。読む範囲と形は、`readCommitClosingReferences` と同じである。
 * 閉じないとき(ファクトリーの行が `Refs` のとき)は、ファクトリーの Issue への参照も数える。
 * その Issue を閉じるのは、コミットのメッセージの閉じる語だけになるため。
 *
 * @param deps 元の Issue と、リポジトリの行を読む保存先と、git。
 * @param run タスクの ID と、PR を作るリポジトリの名前。
 * @param productId タスクが今使うプロダクトの ID。決まっていなければ null。
 * @param from 範囲の起点のコミット。含めない。PR ぜんたいの起点を渡す。
 * @param to 範囲の終わりのコミット。含める。
 * @returns `closing` は、ファクトリーの行が Issue を閉じるときの参照。`keepingOpen` は、閉じないときの参照。
 */
export async function readCommitClosingReadings(
  deps: ClosingDeps,
  run: { readonly workItemId: string; readonly repository: string },
  productId: string | null,
  from: string,
  to: string,
): Promise<{
  readonly closing: CommitClosingRead;
  readonly keepingOpen: CommitClosingRead;
}> {
  const commits = await deps.git.commitsBetween(run.repository, from, to);
  const target = closingTarget(deps, run, productId);
  return {
    closing: commitClosingReferences(
      commits,
      // サブタスクの PR は、親の Issue を閉じないので、閉じる語で親を指すコミットも、注意が必要な変更の印に数える。
      target === undefined || !target.closes
        ? undefined
        : factoryClosedIssue(target.issue, target.pullRequest),
    ),
    keepingOpen: commitClosingReferences(commits, undefined),
  };
}
