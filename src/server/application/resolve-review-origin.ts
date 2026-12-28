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
 * 元のタスク(ファクトリーが作った PR のタスク)から見た、その PR のレビューのタスク。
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
  /** 着手待ちのレビューのタスクが、再レビューを待っているか。 */
  readonly rereviewPending: boolean;
};

/** レビューのタスクから見た、その PR を作った元のタスク。 */
export type OriginItemLink = {
  readonly id: string;
  readonly number: number;
  readonly title: string;
};

/**
 * 指摘を渡す判断のための、元のタスク(レビューした PR を作ったタスク)。
 *
 * `verified` は、PR を作った実行のリポジトリが、レビューした PR のリポジトリと、GitHub の ID で確かめられたか。
 * 確かめられるのは、PR を作った実行が ID を持つときと、持たなくても、元の Issue の記録かプロダクトの登録が ID を持つときである。
 * `current` は、レビューした PR が、元のタスクの今の PR で、レビューのタスクが、その PR のいちばん新しいレビューか。
 */
type HandoffOrigin = {
  readonly item: WorkItem;
  /** PR を作った実行の ID。ファクトリーが最後に push したコミットと、依頼の結び先を引くのに使う。 */
  readonly originRunId: string;
  readonly verified: boolean;
  readonly current: boolean;
};

/** 元のタスクとレビューのタスクを、互いに引く関数。 */
export type ReviewOriginResolver = {
  /**
   * 元のタスクの今の PR をレビューしたタスクのうち、いちばん新しいものを返す。
   *
   * @param item 元のタスク。
   * @param runs 元のタスクの実行。新しい順。
   * @returns レビューのタスク。なければ null。
   */
  readonly reviewOf: (
    item: WorkItem,
    runs: readonly Run[],
  ) => ReviewLink | null;
  /**
   * レビューした PR を作ったタスクを返す。
   *
   * その PR は、元のタスクの今の PR でなくてよい。閉じてやり直したタスクと、着手待ちに戻したタスクも、PR を作ったタスクである。
   *
   * @param target レビューのタスクが結ぶ PR。結ぶ PR がなければ undefined。
   * @returns PR を作った元のタスク。ファクトリーが作った PR でなければ null。
   */
  readonly originItemOf: (
    target: PullRequestTarget | undefined,
  ) => OriginItemLink | null;
  /**
   * レビューした PR を作ったタスクを、指摘を渡す判断のために返す(`HandoffOrigin`)。
   *
   * 結ぶ決まりは `originItemOf` と同じで、GitHub の ID で確かめられたかと、今の PR のいちばん新しいレビューかも返す。
   * PR を作った実行が持つ ID は、持つときに、必ず照らす。
   *
   * @param target レビューのタスクが結ぶ PR。結ぶ PR がなければ undefined。
   * @param reviewItemId レビューのタスクの ID。
   * @returns 元のタスク。ファクトリーが作った PR でなければ null。
   */
  readonly originForHandoff: (
    target: PullRequestTarget | undefined,
    reviewItemId: string,
  ) => HandoffOrigin | null;
};

/** 元のタスクの PR の、レビューのタスクを引く関数。 */
export type PullRequestReviewItems = {
  /**
   * 元のタスクの PR をレビューしたタスクを、新しいものを先頭にして返す。
   *
   * PR の記録が別のタスクに結び直される前にレビューしたタスクも含む。結ぶ決まりは `reviewOf` と同じである。
   * 元のタスクの状態は見ない。PR は、呼ぶ側が決める。
   * `verified` は、リポジトリの GitHub の ID で、結びを確かめられたか。
   * 確かめられるのは、PR を作った実行が ID を持つときと、持たなくても、元の Issue の記録かプロダクトの登録が ID を持つときである。
   * 確かめられないときは、表記と番号だけで結ぶので、作り直したリポジトリのタスクが混ざりうる。表示には足りるが、タスクを動かすには足りない。
   *
   * @param item 元のタスク。ファクトリーが PR を作ったタスク。
   * @param pullRequest 調べる PR。`repositoryId` は、PR を作った実行が持つ GitHub のリポジトリの ID で、なければ null。
   * @returns レビューのタスクと、ID で確かめられたか。タスクがなければ空。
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

// タスクの今の PR を作った実行。着手待ちに戻したタスクは、前の実行の PR を今の PR として扱わない(画面の「PR」の行と同じ)。
// PR を作る側の最新の実行だけを見る。閉じてやり直したタスクは、新しい実行の PR が今の PR である。
function currentPullRequestRun(
  status: WorkItemStatus,
  runs: readonly Run[],
): (Run & { readonly prNumber: number }) | undefined {
  if (status === "todo") return undefined;
  const run = latestImplementationRun(runs);
  return run?.prNumber == null ? undefined : { ...run, prNumber: run.prNumber };
}

/**
 * 元のタスクとレビューのタスクを、互いに引く関数を作る。
 *
 * 保存した記録だけで決める。GitHub は呼ばない。
 * 結ぶのは、リポジトリの表記と PR の番号が同じで、元のタスクの今の PR を作った実行を持つときだけである。
 * リポジトリの GitHub の ID は、両方が持つときに、食い違えば結ばない。
 * 元のタスクが持つ ID は、元の Issue の記録と、プロダクトに登録した同じ表記のリポジトリが持つ。
 * 作り直したリポジトリや、使い回した番号が、無関係なタスクを結ばないための確かめである。
 *
 * @param deps タスク、実行、PR の扱い、Issue の扱い、プロダクトの保存先。
 * @returns 2つのタスクを互いに引く関数。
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
  // 元のタスクが、PR のあるリポジトリについて記録している GitHub の ID。記録がなければ空。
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

  // 表記と番号が同じで PR を作った実行のうち、タスクと ID が結べる、いちばん新しいもの。結べなければ null。
  // 実行が ID を持てば、PR の記録の ID と同じでなければ結ばない。持たなければ、元の Issue の記録と登録の ID と照らす(照らす ID がなければ、結ぶが、確かめられていない)。
  const creationOf = (
    target: PullRequestTarget,
  ): {
    readonly item: WorkItem;
    readonly runId: string;
    readonly verified: boolean;
  } | null => {
    // 新しい順に並ぶので、いちばん新しく作った実行のタスクを先に調べる。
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
      // いちばん新しいタスクを先頭にする。登録が同じ時刻なら、番号の大きい方が新しい。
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
        // PR を作った実行が、タスクの今の PR を作った実行で、レビューのタスクが、その PR のいちばん新しいレビューであること。
        current:
          latestImplementationRun(runs)?.id === found.runId &&
          reviewOf(found.item, runs)?.id === reviewItemId,
      };
    },
  };
}
