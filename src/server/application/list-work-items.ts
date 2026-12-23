import { conflictAwaitsReview } from "@/server/application/conflict-review-wait";
import type { FindingFixHolds } from "@/server/application/finding-fix-holds";
import type { FindingFixProgress } from "@/server/application/finding-fix-progress";
import type { StopResumes } from "@/server/application/paused-runs";
import { listPendingChangeItems } from "@/server/application/pending-issue-changes";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import type { IssueIntakeStore } from "@/server/application/ports/issue-intake-store";
import type { PostMergeWatchStore } from "@/server/application/ports/post-merge-watch-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  RunRepository,
  RunSummary,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import type { PullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { resolveWorkItemStart } from "@/server/application/resolve-work-item-start";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { automatedWorkIdle } from "@/server/application/start-conditions";
import type {
  FindingFixWait,
  ReviewResultWaiting,
} from "@/server/domain/finding-fix-status";
import {
  type PostMergeProblem,
  postMergeProblemOf,
} from "@/server/domain/post-merge";
import type { RiskTier } from "@/server/domain/risk-tier";
import { pullRequestRunId, type StopResumeState } from "@/server/domain/run";
import type { StartBlocker } from "@/server/domain/start-blocker";
import type { WorkItemSummary } from "@/server/domain/work-item";
import {
  type ChildrenProgress,
  childrenProgressOf,
} from "@/server/domain/work-item-split";

/** 一覧に並べる作業項目に、最後の実行と、実際に使うリポジトリと、着手できない理由を足したもの。 */
export type ListedWorkItem = WorkItemSummary & {
  /** 回数が一番大きい実行。実行がなければ null。 */
  readonly run: RunSummary | null;
  /** 実際に使うリポジトリの正式な表記。決まらなければ null。終わった項目は、決める読みをしないので、持たない(null と区別する)。 */
  readonly effectiveRepository?: string | null;
  /** 着手待ちの項目を始められない理由。着手待ちでないか、始められれば null。 */
  readonly startBlocker: StartBlocker | null;
  /** 実行を始めていない修正依頼が、並んでいるか。一覧の行が「修正待ち」を出すのに使う。 */
  readonly changeRequestQueued: boolean;
  /** PR の確認待ちの項目の PR が、既定のブランチと衝突しているか。調査の項目は、常に偽。一覧の行が、PR の番号の後ろに「衝突しています」を出すのに使う。 */
  readonly pullRequestConflicting: boolean;
  /**
   * 元の Issue に、確認済みにしていない変化(本文の編集か、新しいコメント)があるか。Issue から足した項目だけが真になる。
   * 詳細の `issue.changes` と同じ決めである(`pendingIssueChanges`)。一覧の行が、項目を開かなくても気づける印を出すのに使う。
   */
  readonly issueChanged: boolean;
  /**
   * マージのコミットの CI を待つ項目の、人に知らせる問題。CI の失敗(`ci_failed`)か、終わらないまま長さが過ぎたこと(`ci_pending`)。ほかの項目は null。
   * 人の出番の `post_merge_problem` と同じ決めである(`postMergeProblemOf`)。一覧が、項目を置くタブと、行の文を決めるのに使う。
   */
  readonly postMergeProblem: PostMergeProblem | null;
  /**
   * 子の完了待ちの親の、子の進み具合。ほかの項目は null。
   * 一覧が、行の文と、失敗か中止の子か、ごみ箱の子があるときに要対応のタブへ置くのに使う。
   */
  readonly childrenProgress: ChildrenProgress | null;
  /**
   * 設計で子に分けた親(分割の行を持つ項目)か。中止にした親も含む。
   * 詳細の `splitParent` と同じ決めである。CLI の補完が、やり直せない親を候補から外すのに使う。
   */
  readonly splitParent: boolean;
  /**
   * 入力待ちの項目の、開いた止まりの状態。人の答えを待っているか(`unanswered`)、答えて続きの枠を待っているか(`queued`)。
   * 一覧の行の2行目が、文を決めるのに使う。入力待ちでない項目と、開いた止まりがない項目は null。
   */
  readonly inputState: "unanswered" | "queued" | null;
  /**
   * 確認待ちのレビューの項目が、指摘の修正かその後の再レビューを待っているときの、待っているもの。ほかの項目は null。
   * 待っている間は、人の出番ではない。一覧が、項目を置くタブと区切りと、2行目の文を決めるのに使う。
   */
  readonly findingFixWait: FindingFixWait | null;
  /**
   * 指摘を渡すのを待つか、修正を待っているときの、待っている相手の元の項目。一覧の行の2行目が、相手の番号を出すのに使う。
   * 使用率か利用の上限で修正が始まらない待ちでも、修正の依頼を持つ項目が入る。ただし、行の文は番号を出さない。
   * 待っていないとき、再レビューを待つとき、相手を決められないとき、相手が消えたときは null。
   */
  readonly findingFixOrigin: {
    readonly id: string;
    readonly number: number;
  } | null;
  /**
   * ファクトリーが作った PR の確認待ちの項目が、その PR のレビューの結果を待っているときの、段階と、レビューの項目の番号。ほかの項目は null。
   * 待っている間は、人の出番ではない。一覧が、項目を置くタブと区切りと、2行目の文を決めるのに使う。
   */
  readonly reviewResultWait: ReviewResultWaiting | null;
  /**
   * PR の確認待ちの項目の、今の PR の危険度の段階。詳細の「危険度」の行と同じ決めである(`RunRepository.listPullRequestRiskTiers`)。
   * 記録がない項目と、ほかの状態の項目は null。一覧の行が、人の番の PR の危険度が高いことを出すのに使う。
   */
  readonly riskTier: RiskTier | null;
  /**
   * 一時停止の項目の最後の実行を、ファクトリーが止まった後に、ファクトリーが自分で再開するか(`StopResumeState`)。
   * `will_resume` のとき、一覧の行と詳細は、利用者に再開を求めず、自動で再開すると伝える。`gave_up` のとき、自動では再開しなかったと伝える。
   */
  readonly stopResume: StopResumeState;
};

// 入力待ちの項目の、開いた止まりの状態。答えた後の止まりを先に見る。
function inputStateOf(
  item: Pick<WorkItemSummary, "id" | "status">,
  queued: ReadonlySet<string>,
  unanswered: ReadonlySet<string>,
): "unanswered" | "queued" | null {
  if (item.status !== "awaiting_input") return null;
  if (queued.has(item.id)) return "queued";
  return unanswered.has(item.id) ? "unanswered" : null;
}

/** 終わっていない項目の一覧と、終わった項目の数。 */
type WorkItemList = {
  /** 終わっていない項目。並び順の順。 */
  readonly items: ListedWorkItem[];
  /** 終わった(完了か中止の)項目の数。 */
  readonly doneCount: number;
  /** 終わった項目の数を、効いているプロダクトごとに数えたもの。キーはプロダクトの ID で、未定の項目と、項目のないプロダクトは入らない。 */
  readonly doneCountByProduct: ReadonlyMap<string, number>;
};

export type ListWorkItems = () => WorkItemList;

/**
 * 終わっていない作業項目の一覧と、終わった項目の数を返すユースケースを作る。
 *
 * 終わった項目は、数だけを返す。中身は `ListFinishedWorkItems` が、件数を区切って返す。
 * 一覧は読み直しのたびに読むので、増え続ける終わった項目を、毎回は読まないため。
 *
 * @param deps 作業項目、実行、プロダクト、修正依頼の保存先と、着手できない印の置き場と、PR の衝突の印の置き場。プロダクトは、着手できない理由を決めるのに使う。
 *   修正依頼は、並んでいる依頼のある項目を決めるのに使う。
 *   衝突の印は、確認待ちの項目だけに使う。印は取り込みの回の終わりにしか外れないので、確認待ちを離れた項目の印は読まない。
 *   印は PR を作った実行に付くので、最後の実行から引く。PR を閉じてやり直した項目は、閉じた PR の印を読まない。
 *   入力待ちの止まりは、入力待ちの項目の行に、答えたかを足すのに使う。
 *   指摘の修正の読みは、確認待ちのレビューの項目が、修正を待っているかと、PR の確認待ちの項目が、レビューの結果を待っているかを足すのに使う。
 *   元の Issue の変化は、確認済みにしていない変化がある項目を、1回の読みで決めるのに使う。
 *   マージの後の問題は、CI を待つ項目から、知らせる問題がある項目を、1回の読みで決めるのに使う。
 *   止まった後の再開は、ファクトリーが自分で再開する実行を、1回の読みで決めるのに使う。
 * @returns 並び順の順に、最後の実行と、実際に使うリポジトリと、着手できない理由と、依頼が並んでいるかと、PR が衝突しているかと、元の Issue の変化があるかと、入力待ちの止まりの状態と、指摘の修正の待ちを足した、終わっていない作業項目と、終わった項目の数を返す関数。
 *   PR の確認待ちの項目には、レビューの結果の待ちと、今の PR の危険度の段階も足す。
 */
export function createListWorkItems(deps: {
  readonly repository: Pick<
    WorkItemRepository,
    "listUnfinished" | "countFinished"
  >;
  /** 設計で分けた子。子の完了待ちの親の、子の進み具合を数える。ごみ箱の子も数える(`childrenProgressOf`)。子に分けた親かも読む。 */
  readonly splits: Pick<
    WorkItemSplitRepository,
    "listChildStatesAmong" | "listParentsAmong"
  >;
  readonly runs: Pick<RunRepository, "listLatest" | "listPullRequestRiskTiers">;
  readonly products: Pick<ProductRepository, "list">;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    "listQueued" | "findQueued"
  >;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  /** 並んでいる指摘だけの依頼の、ラベルの確かめの結果。衝突が、指摘の修正を待つだけかを決めるのに使う。 */
  readonly findingHolds: Pick<FindingFixHolds, "labelOf">;
  /** 入力待ちの止まり。答えを待っているものと、答えた後で枠を待っているものを読む。 */
  readonly inputRequests: Pick<
    InputRequestRepository,
    "listUnanswered" | "listAnswered"
  >;
  readonly blocks: Pick<StartBlocks, "get" | "reasonOf">;
  readonly conflicts: Pick<PullRequestConflicts, "has" | "awaitsReview">;
  /** 人が頼んでいない作業を、今は始められない理由(`automatedWorkIdle`)。始められれば undefined。レビューか指摘の修正を待つ衝突があるときだけ読む。 */
  readonly automatedIdle: () => ReturnType<typeof automatedWorkIdle>;
  /** 確認待ちのレビューの項目が、指摘の修正を待っているかと、PR の確認待ちの項目が、レビューの結果を待っているかを決める読み。 */
  readonly findingFixes: Pick<
    FindingFixProgress,
    "waitingOf" | "reviewResultWaitOf"
  >;
  /** 元の Issue の変化。項目ごとには読まず、1回でまとめて読む。 */
  readonly issues: Pick<IssueIntakeStore, "listChanges">;
  /** マージのコミットの CI を待つ項目。人に知らせる問題を持つ項目を、1回の読みで決める。 */
  readonly postMerge: Pick<PostMergeWatchStore, "listChecking">;
  /** ファクトリーが止まった後に、自分で再開する実行。一覧の行が、再開を求めない文を出すのに使う。 */
  readonly stopResumes: StopResumes;
  readonly clock: Clock;
}): ListWorkItems {
  return () => {
    const items = deps.repository.listUnfinished();
    // 並んでいる依頼は、作業項目ごとに1件までなので、項目の ID の集合で足りる。
    const queuedItemIds = new Set(
      deps.changeRequests.listQueued().map((request) => request.workItemId),
    );
    // 開いた止まりは、作業項目ごとに1つまでなので、項目の ID の集合で足りる。
    const unansweredItemIds = new Set(
      deps.inputRequests.listUnanswered().map((request) => request.workItemId),
    );
    const queuedInputItemIds = new Set(
      deps.inputRequests.listAnswered().map((request) => request.workItemId),
    );
    const latestRuns = deps.runs.listLatest(items.map((item) => item.id));
    // 生きているプロダクトだけが並ぶ。効いているプロダクトの ID で引く。
    const productRepositories = new Map(
      deps.products
        .list()
        .map((product) => [product.id, product.repositories] as const),
    );
    const finishedCounts = deps.repository.countFinished();
    // 危険度は PR の確認待ちの項目だけが出すので、その項目の分を、まとめて1回で読む。
    const riskTiers = deps.runs.listPullRequestRiskTiers(
      items
        .filter((item) => item.status === "in_review")
        .map((item) => item.id),
    );
    // 知らせる変化を持つ項目。状態は、一覧の項目から引く。
    const statuses = new Map(items.map((item) => [item.id, item.status]));
    const changedItemIds = new Set(
      listPendingChangeItems(deps.issues, (id) => statuses.get(id)).map(
        (entry) => entry.workItemId,
      ),
    );
    const now = deps.clock.now();
    const resuming = deps.stopResumes();
    const problems = new Map(
      deps.postMerge.listChecking().flatMap((check) => {
        const problem = postMergeProblemOf(
          { status: "merge_checking", ci: check.ci, mergedAt: check.mergedAt },
          now,
        );
        return problem === null ? [] : [[check.workItemId, problem] as const];
      }),
    );
    const splitParents = deps.splits.listParentsAmong(
      items.map((item) => item.id),
    );
    // 子の完了待ちの親の子を、項目ごとに読まず、まとめて1回で読む。
    const childStates = deps.splits.listChildStatesAmong(
      items
        .filter((item) => item.status === "awaiting_children")
        .map((item) => item.id),
    );
    const repositoriesOf = (productId: string | null) =>
      productId === null ? undefined : productRepositories.get(productId);
    return {
      items: items.map((item) => {
        const start = resolveWorkItemStart(
          item,
          repositoriesOf(item.effectiveProductId),
          deps.blocks,
          now,
        );
        const run = latestRuns.get(item.id) ?? null;
        const waiting =
          item.kind === "review"
            ? deps.findingFixes.waitingOf({
                id: item.id,
                status: item.status,
                runId: run?.id ?? null,
              })
            : null;
        // 印は PR を作った実行に付く。最後の実行が修正の実行なら、その元の実行である。
        const pullRequestConflicting =
          item.status === "in_review" &&
          run !== null &&
          deps.conflicts.has(pullRequestRunId(run));
        return {
          ...item,
          run,
          effectiveRepository: start.effectiveRepository,
          startBlocker: start.startBlocker,
          changeRequestQueued: queuedItemIds.has(item.id),
          issueChanged: changedItemIds.has(item.id),
          postMergeProblem: problems.get(item.id) ?? null,
          childrenProgress:
            item.status === "awaiting_children"
              ? childrenProgressOf(childStates.get(item.id) ?? [])
              : null,
          splitParent: splitParents.has(item.id),
          inputState: inputStateOf(item, queuedInputItemIds, unansweredItemIds),
          stopResume: run === null ? "none" : (resuming.get(run.id) ?? "none"),
          findingFixWait: waiting?.wait ?? null,
          findingFixOrigin: waiting?.origin ?? null,
          pullRequestConflicting,
          riskTier: riskTiers.get(item.id) ?? null,
          reviewResultWait:
            item.status === "in_review"
              ? deps.findingFixes.reviewResultWaitOf({
                  item,
                  run,
                  conflicting:
                    pullRequestConflicting &&
                    !conflictAwaitsReview(deps, item.id, pullRequestRunId(run)),
                  startBlockerOf: (review) =>
                    resolveWorkItemStart(
                      review,
                      repositoriesOf(review.effectiveProductId),
                      deps.blocks,
                      now,
                    ).startBlocker,
                })
              : null,
        };
      }),
      doneCount: [...finishedCounts.values()].reduce(
        (sum, count) => sum + count,
        0,
      ),
      doneCountByProduct: new Map(
        [...finishedCounts].flatMap(([productId, count]) =>
          productId === null ? [] : [[productId, count] as const],
        ),
      ),
    };
  };
}
