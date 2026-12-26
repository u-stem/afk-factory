import type { IssueIntakeStore } from "@/server/application/ports/issue-intake-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  PullRequestIntakeStore,
  PullRequestTarget,
} from "@/server/application/ports/pull-request-intake-store";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { completedFindingCount } from "@/server/domain/pull-request-review";
import { latestImplementationRun } from "@/server/domain/run";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

/**
 * 元の項目(ファクトリーが作った PR の項目)から見た、その PR のレビューの項目。
 */
export type ReviewLink = {
  readonly id: string;
  readonly number: number;
  readonly status: WorkItemStatus;
  /**
   * 指摘の件数。結果のタブが出す報告(確認待ちと完了のレビューでは、いちばん新しい実行の報告)から、言ってよいときだけ数える(`completedFindingCount`)。
   * 報告がないか、読み戻せないか、最後まで終えていないか(`stopped`)、決まった形でないか(`unstructured`)、省いたものがあるとき(`truncated`)は null。
   * 確認待ちと完了以外の状態は、件数を言わないので null。
   */
  readonly findingCount: number | null;
  /** 着手待ちのレビューの項目が、再レビューを待っているか。 */
  readonly rereviewPending: boolean;
};

/** レビューの項目から見た、その PR を作った元の項目。 */
export type OriginItemLink = {
  readonly id: string;
  readonly number: number;
  readonly title: string;
};

/**
 * 指摘を渡す判断のための、元の項目(レビューした PR を作った項目)。
 *
 * `verified` は、PR を作った実行のリポジトリが、レビューした PR のリポジトリと、GitHub の ID で確かめられたか。
 * 確かめられるのは、PR を作った実行が ID を持つときと、持たなくても、元の Issue の記録かプロダクトの登録が ID を持つときである。
 * `current` は、レビューした PR が、元の項目の今の PR で、レビューの項目が、その PR のいちばん新しいレビューか。
 */
type HandoffOrigin = {
  readonly item: WorkItem;
  /** PR を作った実行の ID。ファクトリーが最後に push したコミットと、依頼の結び先を引くのに使う。 */
  readonly originRunId: string;
  readonly verified: boolean;
  readonly current: boolean;
};

/** 元の項目とレビューの項目を、互いに引く関数。 */
export type ReviewOriginResolver = {
  /**
   * 元の項目の今の PR をレビューした項目のうち、いちばん新しいものを返す。
   *
   * @param item 元の項目。
   * @param runs 元の項目の実行。新しい順。
   * @returns レビューの項目。なければ null。
   */
  readonly reviewOf: (
    item: WorkItem,
    runs: readonly Run[],
  ) => ReviewLink | null;
  /**
   * レビューした PR を作った項目を返す。
   *
   * その PR は、元の項目の今の PR でなくてよい。閉じてやり直した項目と、着手待ちに戻した項目も、PR を作った項目である。
   *
   * @param target レビューの項目が結ぶ PR。結ぶ PR がなければ undefined。
   * @returns PR を作った元の項目。ファクトリーが作った PR でなければ null。
   */
  readonly originItemOf: (
    target: PullRequestTarget | undefined,
  ) => OriginItemLink | null;
  /**
   * レビューした PR を作った項目を、指摘を渡す判断のために返す(`HandoffOrigin`)。
   *
   * 結ぶ決まりは `originItemOf` と同じで、GitHub の ID で確かめられたかと、今の PR のいちばん新しいレビューかも返す。
   * PR を作った実行が持つ ID は、持つときに、必ず照らす。
   *
   * @param target レビューの項目が結ぶ PR。結ぶ PR がなければ undefined。
   * @param reviewItemId レビューの項目の ID。
   * @returns 元の項目。ファクトリーが作った PR でなければ null。
   */
  readonly originForHandoff: (
    target: PullRequestTarget | undefined,
    reviewItemId: string,
  ) => HandoffOrigin | null;
};

/** 元の項目の PR の、レビューの項目を引く関数。 */
export type PullRequestReviewItems = {
  /**
   * 元の項目の PR をレビューした項目を、新しいものを先頭にして返す。
   *
   * PR の記録が別の項目に結び直される前にレビューした項目も含む。結ぶ決まりは `reviewOf` と同じである。
   * 元の項目の状態は見ない。PR は、呼ぶ側が決める。
   * `verified` は、リポジトリの GitHub の ID で、結びを確かめられたか。
   * 確かめられるのは、PR を作った実行が ID を持つときと、持たなくても、元の Issue の記録かプロダクトの登録が ID を持つときである。
   * 確かめられないときは、表記と番号だけで結ぶので、作り直したリポジトリの項目が混ざりうる。表示には足りるが、項目を動かすには足りない。
   *
   * @param item 元の項目。ファクトリーが PR を作った項目。
   * @param pullRequest 調べる PR。`repositoryId` は、PR を作った実行が持つ GitHub のリポジトリの ID で、なければ null。
   * @returns レビューの項目と、ID で確かめられたか。項目がなければ空。
   */
  readonly reviewItemsOf: (
    item: Pick<WorkItem, "id" | "effectiveProductId">,
    pullRequest: {
      readonly repository: string;
      readonly repositoryId?: string | null | undefined;
      readonly prNumber: number;
    },
  ) => {
    readonly items: readonly WorkItem[];
    readonly verified: boolean;
  };
};

// リポジトリの表記を比べる。GitHub の表記は、大文字と小文字を区別しない。
function sameRepository(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

// 項目の今の PR を作った実行。着手待ちに戻した項目は、前の実行の PR を今の PR として扱わない(画面の「PR」の行と同じ)。
// PR を作る側の最新の実行だけを見る。閉じてやり直した項目は、新しい実行の PR が今の PR である。
function currentPullRequestRun(
  status: WorkItemStatus,
  runs: readonly Run[],
): (Run & { readonly prNumber: number }) | undefined {
  if (status === "todo") return undefined;
  const run = latestImplementationRun(runs);
  return run?.prNumber == null ? undefined : { ...run, prNumber: run.prNumber };
}

/**
 * 元の項目とレビューの項目を、互いに引く関数を作る。
 *
 * 保存した記録だけで決める。GitHub は呼ばない。
 * 結ぶのは、リポジトリの表記と PR の番号が同じで、元の項目の今の PR を作った実行を持つときだけである。
 * リポジトリの GitHub の ID は、両方が持つときに、食い違えば結ばない。
 * 元の項目が持つ ID は、元の Issue の記録と、プロダクトに登録した同じ表記のリポジトリが持つ。
 * 作り直したリポジトリや、使い回した番号が、無関係な項目を結ばないための確かめである。
 *
 * @param deps 作業項目、実行、PR の扱い、Issue の扱い、プロダクトの保存先。
 * @returns 2つの項目を互いに引く関数。
 */
export function createResolveReviewOrigin(deps: {
  readonly repository: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<
    RunRepository,
    "listByWorkItem" | "listPullRequestCreations"
  >;
  readonly pullRequests: Pick<
    PullRequestIntakeStore,
    "findByWorkItem" | "listReviewItems"
  >;
  readonly issues: Pick<IssueIntakeStore, "findByWorkItem">;
  readonly products: Pick<ProductRepository, "findById">;
}): ReviewOriginResolver & PullRequestReviewItems {
  // 元の項目が、PR のあるリポジトリについて記録している GitHub の ID。記録がなければ空。
  const recordedRepositoryIds = (
    item: Pick<WorkItem, "id" | "effectiveProductId">,
    repository: string,
  ): readonly string[] => {
    const ids: string[] = [];
    const issue = deps.issues.findByWorkItem(item.id);
    if (issue !== undefined && sameRepository(issue.repository, repository)) {
      ids.push(issue.repositoryId);
    }
    const product =
      item.effectiveProductId === null
        ? undefined
        : deps.products.findById(item.effectiveProductId);
    const registered = product?.repositories.find((candidate) =>
      sameRepository(candidate.fullName, repository),
    );
    if (registered?.githubId != null) ids.push(registered.githubId);
    return ids;
  };

  // 表記と番号が同じで PR を作った実行のうち、項目と ID が結べる、いちばん新しいもの。結べなければ null。
  // 実行が ID を持てば、PR の記録の ID と同じでなければ結ばない。持たなければ、元の Issue の記録と登録の ID と照らす(照らす ID がなければ、結ぶが、確かめられていない)。
  const creationOf = (
    target: PullRequestTarget,
  ): {
    readonly item: WorkItem;
    readonly runId: string;
    readonly verified: boolean;
  } | null => {
    // 新しい順に並ぶので、いちばん新しく作った実行の項目を先に調べる。
    for (const creation of deps.runs.listPullRequestCreations(
      target.repository,
      target.number,
    )) {
      const found = deps.repository.findById(creation.workItemId);
      if (found === undefined || found.kind === "review") continue;
      // 実行が ID を持てば、それだけで照らす。登録し直したリポジトリや、元の Issue の記録は見ない。実行が着手したときの ID が、いちばん確かだからである。
      if (creation.repositoryId !== null) {
        if (creation.repositoryId !== target.repositoryId) continue;
        return { item: found, runId: creation.runId, verified: true };
      }
      const recorded = recordedRepositoryIds(found, target.repository);
      if (!recorded.every((id) => id === target.repositoryId)) continue;
      return {
        item: found,
        runId: creation.runId,
        verified: recorded.length > 0,
      };
    }
    return null;
  };

  const reviewItemsOf: PullRequestReviewItems["reviewItemsOf"] = (
    item,
    pullRequest,
  ) => {
    // 実行が ID を持てば、それだけで照らす(`creationOf` と同じ決まり)。
    const recorded =
      pullRequest.repositoryId == null
        ? recordedRepositoryIds(item, pullRequest.repository)
        : [pullRequest.repositoryId];
    const items = deps.pullRequests
      .listReviewItems(pullRequest.repository, pullRequest.prNumber)
      .filter(({ repositoryId }) => recorded.every((id) => id === repositoryId))
      .flatMap(({ workItemId }) => {
        const found = deps.repository.findById(workItemId);
        return found?.kind === "review" ? [found] : [];
      })
      // いちばん新しい項目を先頭にする。登録が同じ時刻なら、番号の大きい方が新しい。
      .sort(
        (a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() || b.number - a.number,
      );
    return { items, verified: recorded.length > 0 };
  };

  const reviewOf: ReviewOriginResolver["reviewOf"] = (item, runs) => {
    if (item.kind === "review") return null;
    const run = currentPullRequestRun(item.status, runs);
    if (run === undefined) return null;
    const review = reviewItemsOf(item, run).items[0];
    if (review === undefined) return null;
    // 件数は、結果のタブが出す報告(結果を読める状態では、いちばん新しい実行の報告)から、言ってよいときだけ数える。
    // 読み戻せなかった報告を、前の回の報告で置き換えない。
    const report =
      review.status === "reported" || review.status === "done"
        ? deps.runs.listByWorkItem(review.id)[0]?.reviewReport
        : undefined;
    return {
      id: review.id,
      number: review.number,
      status: review.status,
      findingCount:
        report === undefined || report === null
          ? null
          : completedFindingCount(report),
      rereviewPending:
        review.status === "todo" &&
        deps.pullRequests.findByWorkItem(review.id)?.rereviewPending != null,
    };
  };

  return {
    reviewOf,
    reviewItemsOf,

    originItemOf(target) {
      if (target === undefined) return null;
      const found = creationOf(target);
      if (found === null) return null;
      const { id, number, title } = found.item;
      return { id, number, title };
    },

    originForHandoff(target, reviewItemId) {
      if (target === undefined) return null;
      const found = creationOf(target);
      if (found === null) return null;
      const runs = deps.runs.listByWorkItem(found.item.id);
      return {
        item: found.item,
        originRunId: found.runId,
        verified: found.verified,
        // PR を作った実行が、項目の今の PR を作った実行で、レビューの項目が、その PR のいちばん新しいレビューであること。
        current:
          latestImplementationRun(runs)?.id === found.runId &&
          reviewOf(found.item, runs)?.id === reviewItemId,
      };
    },
  };
}
