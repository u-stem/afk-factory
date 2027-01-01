import type { CleanReviewCompletion } from "@/server/application/complete-clean-review";
import {
  continuationBlocksOf,
  type ContinuationWait,
  continuationWaitOf,
} from "@/server/application/continuation-wait";
import type { CurrentCiRepair } from "@/server/application/current-ci-repair";
import type { FactoryStop } from "@/server/application/factory-stops";
import type { FindingFixProgress } from "@/server/application/finding-fix-progress";
import type { StopResumes } from "@/server/application/paused-runs";
import { listPendingChangeItems } from "@/server/application/pending-issue-changes";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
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
import type { PullRequestWaits } from "@/server/application/pull-request-waits";
import { resolveWorkItemStart } from "@/server/application/resolve-work-item-start";
import { readSiblingBlocks } from "@/server/application/sibling-blocks";
import type { StartBlocks } from "@/server/application/start-blocks";
import type {
  OriginLink,
  WorkItemLineage,
} from "@/server/application/work-item-lineage";
import { ciRepairActor } from "@/server/domain/ci-repair";
import type { FindingFixWait } from "@/server/domain/finding-fix-status";
import {
  type HumanTurnKind,
  humanTurnOf,
  type HumanTurnSource,
} from "@/server/domain/human-turn";
import type { BriefKind } from "@/server/domain/input-brief";
import { type InputRequest, stopKindOf } from "@/server/domain/input-request";
import {
  type PostMergeProblem,
  postMergeProblemOf,
} from "@/server/domain/post-merge";
import type { FactoryWait } from "@/server/domain/pull-request-wait";
import { pullRequestRunId, type StopResumeState } from "@/server/domain/run";
import type { StartBlocker } from "@/server/domain/start-blocker";
import type { WorkItemLink, WorkItemSummary } from "@/server/domain/work-item";
import {
  type ChildrenProgress,
  childrenProgressOf,
  type ChildState,
} from "@/server/domain/work-item-split";

/** 一覧に並べるタスクに、最後の実行と、実際に使うリポジトリと、着手できない理由を足したもの。 */
export type ListedWorkItem = WorkItemSummary & {
  /** 回数が一番大きい実行。実行がなければ null。 */
  readonly run: RunSummary | null;
  /** 実際に使うリポジトリの正式な表記。決まらなければ null。終わったタスクは、決める読みをしないので、持たない(null と区別する)。 */
  readonly effectiveRepository?: string | null;
  /** 着手できない理由。着手待ちでないか、着手できれば null。 */
  readonly startBlocker: StartBlocker | null;
  /** 実行を始めていない修正依頼が、並んでいるか。一覧の行が「修正待ち」を出すのに使う。 */
  readonly changeRequestQueued: boolean;
  /** PR の確認待ちのタスクの PR が、既定のブランチと衝突しているか。調査のタスクは、常に偽。一覧の行が、PR の番号の後ろに「衝突しています」を出すのに使う。 */
  readonly pullRequestConflicting: boolean;
  /**
   * PR の確認待ちのタスクの PR の CI が落ちていて、人が動かないと進まないか(`ciRepairActor`)。ファクトリーが扱っている間と、ほかの状態のタスクは偽。
   * 一覧の行が、PR の番号の後ろに「CI が失敗しています」を出すのに使う。修正依頼が並んでいるかは見ない。どの文を先に出すかは、行の文の決まり(`rowNoteOf`)が決めるため。
   */
  readonly pullRequestCiFailed: boolean;
  /**
   * 元の Issue に、確認済みにしていない変化(本文の編集か、新しいコメント)があるか。Issue から足したタスクだけが真になる。
   * 詳細の `issue.changes` と同じ決めである(`pendingIssueChanges`)。一覧の行が、タスクを開かなくても気づける印を出すのに使う。
   */
  readonly issueChanged: boolean;
  /**
   * マージのコミットの CI を待つタスクの、人に知らせる問題。CI の失敗(`ci_failed`)か、終わらないまま長さが過ぎたこと(`ci_pending`)。ほかのタスクは null。
   * 人の出番の `post_merge_problem` と同じ決めである(`postMergeProblemOf`)。一覧が、タスクを置くタブと、行の文を決めるのに使う。
   */
  readonly postMergeProblem: PostMergeProblem | null;
  /**
   * サブタスクの完了待ちの親の、サブタスクの進み具合。ほかのタスクは null。終わった仕事の一覧(`createListFinishedWorks`)では、終わった親も持つ。
   * 一覧が、進み具合を出すのと、失敗か中止のサブタスクか、ごみ箱のサブタスクがあるときに要対応へ置くのに使う。
   */
  readonly childrenProgress: ChildrenProgress | null;
  /**
   * サブタスクの完了待ちの親の、サブタスクへのリンク。順番(`order`)の順で、ごみ箱のサブタスクは入れない。ほかのタスクは null。終わった仕事の一覧では、終わった親も持つ。
   * 一覧と履歴が、親の行の下に、終わったものも含めたサブタスクを並べるのに使う。終わったタスクを1件ずつ返す一覧(`createListFinishedWorkItems`)は、この欄を持たない。
   */
  readonly children?: readonly WorkItemLink[] | null;
  /**
   * 設計でサブタスクに分けた親(分割の行を持つタスク)か。中止にした親も含む。
   * 詳細の `splitParent` と同じ決めである。一覧の行が、行き先のタブを決めるのと、CLI の補完が、やり直せない親を候補から外すのに使う。
   */
  readonly splitParent: boolean;
  /**
   * 入力待ちのタスクの、開いた止まりの状態。人の答えを待っているか(`unanswered`)、答えて続きの枠を待っているか(`queued`)。
   * 一覧の行の状態と、題の下の理由を決めるのに使う。入力待ちでないタスクと、開いた止まりがないタスクは null。
   */
  readonly inputState: "unanswered" | "queued" | null;
  /**
   * 人の答えを待っている止まりの種類(`stopKindOf`)。人に決めてほしいことがあるか、もう済んでいたか、終わらなかったか。
   * 一覧の行の、次にすることを決めるのに使う。要点がない止まりと、答えを待っていないタスクは null。
   */
  readonly stopKind: BriefKind | null;
  /**
   * 答えた後の入力待ちか、「再開」か承認の後の一時停止の、続きを止めているファクトリー全体の理由(`continuationWaitOf`)。
   * 一覧の行の状態と、題の下の理由を決めるのに使う。枠を待つだけのタスクと、続きを待っていないタスクは null。
   */
  readonly continuationWait: ContinuationWait | null;
  /**
   * 確認待ちのレビューのタスクが、指摘の修正かその後の再レビューを待っているときの、待っているもの。ほかのタスクは null。
   * 待っている間は、人の出番ではない。一覧が、タスクを置く区切りと、行の状態を決めるのに使う。
   */
  readonly findingFixWait: FindingFixWait | null;
  /**
   * 指摘を渡すのを待つか、修正を待っているときの、待っている相手の元のタスク。CLI が、相手の番号を出すのに使う。
   * 使用率か利用の上限で修正が始まらない待ちでも、修正の依頼を持つタスクが入る。ただし、行の文は番号を出さない。
   * 待っていないとき、再レビューを待つとき、相手を決められないとき、相手が消えたときは null。
   */
  readonly findingFixOrigin: {
    readonly id: string;
    readonly number: number;
  } | null;
  /**
   * 前のサブタスクの PR のマージを待つサブタスク(`predecessor_unmerged`)を、今止めているタスクの番号。ほかのタスクは空。
   * もうマージされた前のサブタスクは入れない。一覧の行の理由が、どのタスクを待っているかを言うのに使う。
   */
  readonly blockedBy: readonly number[];
  /**
   * PR の確認待ちのタスクが、ファクトリーが進めるのを待っているときの、待っているものと、レビューのタスクの番号(`PullRequestWaits.factoryWaitOf`)。人の出番のタスクと、ほかの状態のタスクは null。
   * 待っている間は、人の出番ではない。一覧が、タスクを置く区切りと、行の状態を決めるのに使う。
   */
  readonly factoryWait: FactoryWait | null;
  /**
   * PR の確認待ちのタスクの、今の PR は、注意が必要な変更を含むか(`RunRepository.listCautioned`)。ほかの状態のタスクは false。
   * 履歴と離席の行が、人の番の PR に、そのことを添えるのに使う。
   */
  readonly cautioned: boolean;
  /**
   * 一時停止のタスクの最後の実行を、ファクトリーが止まった後に、ファクトリーが自分で再開するか(`StopResumeState`)。
   * `will_resume` のとき、一覧の行と詳細は、利用者に再開を求めず、自動で再開すると伝える。`gave_up` のとき、自動では再開しなかったと伝える。
   */
  readonly stopResume: StopResumeState;
  /**
   * タスクが、今、人の番か。人の番なら、その種類(`humanTurnOf`)。人の番でなければ null。終わったタスクは、決めないので、持たない。
   * 指摘がなく、GitHub への投稿が片づくのを待つだけのレビューは、片づけばファクトリーが完了にするので、人の番にしない。「おかえり」の「あなたの番」と同じ決めである。
   * 一覧が、タスクを「要対応」に置くかを決めるのに使う。
   */
  readonly turn?: HumanTurnKind | null;
  /** サブタスクの親。サブタスクでないか、親を削除していれば null。終わったタスクは、引く読みをしないので、持たない(null と区別する)。一覧が、サブタスクを親の下に並べるのに使う。 */
  readonly parent?: WorkItemLink | null;
  /** レビューと監査の、元のタスク(`createWorkItemLineage`)。ほかのタスクと、結べないものは null。終わったタスクは持たない。一覧が、レビューと監査を元のタスクの行にまとめるのに使う。 */
  readonly origin?: OriginLink | null;
};

// 入力待ちのタスクの、開いた止まりの状態と種類。答えた後の止まりを先に見る。
// 入力待ちの間は、最後の実行が、止まった実行である。
function stopOf(
  item: Pick<WorkItemSummary, "id" | "status">,
  run: RunSummary | null,
  queued: ReadonlySet<string>,
  unanswered: ReadonlyMap<string, InputRequest>,
): Pick<ListedWorkItem, "inputState" | "stopKind"> {
  if (item.status !== "awaiting_input") return NO_STOP;
  if (queued.has(item.id)) return { inputState: "queued", stopKind: null };
  const stop = unanswered.get(item.id);
  return stop === undefined
    ? NO_STOP
    : {
        inputState: "unanswered",
        stopKind: stopKindOf(stop, run?.startSha ?? null),
      };
}

const NO_STOP = { inputState: null, stopKind: null } as const;

// PR の確認待ちのタスクの、PR のマージを止める事実。
// 衝突の印と CI の失敗は、PR を作った実行に付く。最後の実行が修正の実行なら、その元の実行である。
function mergeBlocksOf(
  deps: {
    readonly conflicts: Pick<PullRequestConflicts, "has">;
    readonly ciRepair: CurrentCiRepair;
  },
  { status }: Pick<WorkItemSummary, "status">,
  run: RunSummary | null,
): Pick<ListedWorkItem, "pullRequestConflicting" | "pullRequestCiFailed"> {
  if (status !== "in_review" || run === null) {
    return { pullRequestConflicting: false, pullRequestCiFailed: false };
  }
  const originRunId = pullRequestRunId(run);
  const repair = deps.ciRepair(originRunId);
  return {
    pullRequestConflicting: deps.conflicts.has(originRunId),
    pullRequestCiFailed:
      repair !== undefined && ciRepairActor(repair) === "person",
  };
}

// タスクが人の番か。投稿が片づくのを待つだけのレビューは、人の番から外す。
function turnOf(
  item: HumanTurnSource & Pick<WorkItemSummary, "id">,
  cleanReviews: Pick<CleanReviewCompletion, "awaitsPost">,
): HumanTurnKind | null {
  const turn = humanTurnOf(item);
  return turn === "report" && cleanReviews.awaitsPost(item.id) ? null : turn;
}

/** 終わっていないタスクの一覧と、終わったタスクの数。 */
type WorkItemList = {
  /** 終わっていないタスク。並び順の順。 */
  readonly items: ListedWorkItem[];
  /** 終わった(完了か中止の)タスクの数。 */
  readonly doneCount: number;
  /** 終わったタスクの数を、効いているプロダクトごとに数えたもの。キーはプロダクトの ID で、未定のタスクと、タスクのないプロダクトは入らない。 */
  readonly doneCountByProduct: ReadonlyMap<string, number>;
};

export type ListWorkItems = () => WorkItemList;

// サブタスクの完了待ちの親の、サブタスクの進み具合と、サブタスクへのリンク。ごみ箱のサブタスクは、進み具合には数えるが、開けないのでリンクにしない。
function childrenOf(
  splits: Pick<WorkItemSplitRepository, "listChildLinks">,
  { id, status }: Pick<WorkItemSummary, "id" | "status">,
  states: ReadonlyMap<string, readonly ChildState[]>,
): Pick<ListedWorkItem, "childrenProgress" | "children"> {
  if (status !== "awaiting_children") {
    return { childrenProgress: null, children: null };
  }
  return {
    childrenProgress: childrenProgressOf(states.get(id) ?? []),
    children: splits
      .listChildLinks(id)
      .filter((child) => !child.deleted)
      .map((child) => ({
        id: child.id,
        number: child.number,
        title: child.title,
        status: child.status,
      })),
  };
}

// 前のサブタスクを待つサブタスクを、今止めているタスクの番号。もうマージされた前のサブタスクは、もう止めていないので入れない。
function blockedByOf(
  splits: Parameters<typeof readSiblingBlocks>[0],
  id: string,
  startBlocker: StartBlocker | null,
): readonly number[] {
  if (startBlocker !== "predecessor_unmerged") return [];
  const blockedBy = readSiblingBlocks(splits, id)?.blockedBy ?? [];
  return blockedBy.flatMap(({ number, merged }) => (merged ? [] : [number]));
}

/**
 * 終わっていないタスクの一覧と、終わったタスクの数を返すユースケースを作る。
 *
 * 終わったタスクは、数だけを返す。中身は `ListFinishedWorkItems` が、件数を区切って返す。
 * 一覧は読み直しのたびに読むので、増え続ける終わったタスクを、毎回は読まないため。
 *
 * @param deps タスク、実行、プロダクト、修正依頼の保存先と、着手できない印の置き場と、PR の衝突の印の置き場。プロダクトは、着手できない理由を決めるのに使う。
 *   修正依頼は、並んでいる依頼のあるタスクを決めるのに使う。
 *   衝突の印は、確認待ちのタスクだけに使う。印は取り込みの回の終わりにしか外れないので、確認待ちを離れたタスクの印は読まない。
 *   印は PR を作った実行に付くので、最後の実行から引く。PR を閉じてやり直したタスクは、閉じた PR の印を読まない。
 *   入力待ちの止まりは、入力待ちのタスクの行に、答えたかと、止まりの種類を足すのに使う。
 *   指摘の修正の読みは、確認待ちのレビューのタスクが、修正を待っているかを足すのに使う。
 *   PR の待ちの読みは、PR の確認待ちのタスクが、ファクトリーが進めるのを待っているかを足すのに使う。
 *   CI の失敗の読みは、PR の確認待ちのタスクの PR の CI が落ちていて、人が動く番かを足すのに使う。衝突の印と同じく、PR を作った実行で引く。
 *   元の Issue の変化は、確認済みにしていない変化があるタスクを、1回の読みで決めるのに使う。
 *   マージの後の問題は、CI を待つタスクから、知らせる問題があるタスクを、1回の読みで決めるのに使う。
 *   止まった後の再開は、ファクトリーが自分で再開する実行を、1回の読みで決めるのに使う。
 * @returns 並び順の順に、最後の実行と、実際に使うリポジトリと、着手できない理由と、依頼が並んでいるかと、PR が衝突しているかと、CI が落ちていて人の番かと、元の Issue の変化があるかと、入力待ちの止まりの状態と種類と、指摘の修正の待ちを足した、終わっていないタスクと、終わったタスクの数を返す関数。
 *   PR の確認待ちのタスクには、ファクトリーが進めるのを待っているかと、今の PR は注意が必要な変更を含むかも足す。
 *   どのタスクにも、人の番かと、属する仕事(サブタスクの親と、レビューと監査の元のタスク)を足す。
 */
export function createListWorkItems(deps: {
  readonly repository: Pick<
    WorkItemRepository,
    "listUnfinished" | "countFinished"
  >;
  /** 設計で分けたサブタスク。サブタスクの完了待ちの親の、サブタスクの進み具合を数える。ごみ箱のサブタスクも数える(`childrenProgressOf`)。サブタスクに分けた親かも読む。 */
  readonly splits: Pick<
    WorkItemSplitRepository,
    | "listChildStatesAmong"
    | "listParentsAmong"
    | "findParentOf"
    | "listChildLinks"
  >;
  readonly runs: Pick<
    RunRepository,
    "listLatest" | "listCautioned" | "listByWorkItem"
  >;
  readonly products: Pick<ProductRepository, "list">;
  readonly changeRequests: Pick<ChangeRequestRepository, "listQueued">;
  /** 入力待ちの止まり。答えを待っているものと、答えた後で枠を待っているものを読む。 */
  readonly inputRequests: Pick<
    InputRequestRepository,
    "listUnanswered" | "listAnswered"
  >;
  readonly blocks: Pick<StartBlocks, "get" | "reasonOf">;
  readonly conflicts: Pick<PullRequestConflicts, "has">;
  /** PR の、まだ片づいていない CI の失敗を読む。人の出番と PR の待ちと同じものを渡す。 */
  readonly ciRepair: CurrentCiRepair;
  /** 確認待ちのレビューのタスクが、指摘の修正を待っているかを決める読み。 */
  readonly findingFixes: Pick<FindingFixProgress, "waitingOf">;
  /** PR の確認待ちのタスクが、ファクトリーが進めるのを待っているかを決める読み。詳細と同じものを渡す。 */
  readonly pullRequestWaits: Pick<PullRequestWaits, "factoryWaitOf">;
  /** 元の Issue の変化。タスクごとには読まず、1回でまとめて読む。 */
  readonly issues: Pick<IssueIntakeStore, "listChanges">;
  /** マージのコミットの CI を待つタスク。人に知らせる問題を持つタスクを、1回の読みで決める。 */
  readonly postMerge: Pick<PostMergeWatchStore, "listChecking">;
  /** ファクトリーが止まった後に、自分で再開する実行。一覧の行が、再開を求めない文を出すのに使う。 */
  readonly stopResumes: StopResumes;
  /** 新しい作業を始めない、ファクトリー全体の理由(`factoryStopsOf`)。引数は、人が頼んだ作業か。続きを待つタスクの行が、始まらない理由を言うのに使う。詳細と同じものを渡す。 */
  readonly factoryStops: (humanWork: boolean) => readonly FactoryStop[];
  /** 指摘がなく、投稿が片づくのを待つだけのレビュー。人の番から外す。人の出番と「おかえり」と同じものを渡す。 */
  readonly cleanReviews: Pick<CleanReviewCompletion, "awaitsPost">;
  /** タスクが属する仕事(サブタスクの親と、レビューと監査の元のタスク)を引く関数。 */
  readonly lineageOf: WorkItemLineage;
  readonly clock: Clock;
}): ListWorkItems {
  return () => {
    const items = deps.repository.listUnfinished();
    // 並んでいる依頼は、タスクごとに1件までなので、タスクの ID の集合で足りる。
    const queuedItemIds = new Set(
      deps.changeRequests.listQueued().map((request) => request.workItemId),
    );
    // 開いた止まりは、タスクごとに1つまでなので、タスクの ID で引ける。
    const unansweredStops = new Map(
      deps.inputRequests
        .listUnanswered()
        .map((request) => [request.workItemId, request] as const),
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
    // 注意が必要な変更は PR の確認待ちのタスクだけが出すので、そのタスクの分を、まとめて1回で読む。
    const cautioned = deps.runs.listCautioned(
      items
        .filter((item) => item.status === "in_review")
        .map((item) => item.id),
    );
    // 知らせる変化を持つタスク。状態は、一覧のタスクから引く。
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
    // サブタスクの完了待ちの親のサブタスクを、タスクごとに読まず、まとめて1回で読む。
    const childStates = deps.splits.listChildStatesAmong(
      items
        .filter((item) => item.status === "awaiting_children")
        .map((item) => item.id),
    );
    return {
      items: items.map((item) => {
        const run = latestRuns.get(item.id) ?? null;
        const stop = stopOf(item, run, queuedInputItemIds, unansweredStops);
        const continuationWait = continuationWaitOf(
          { status: item.status, inputState: stop.inputState, run },
          deps.factoryStops,
        );
        const start = resolveWorkItemStart(
          item,
          item.effectiveProductId === null
            ? undefined
            : productRepositories.get(item.effectiveProductId),
          continuationBlocksOf(deps.blocks, continuationWait),
          now,
        );
        const waiting =
          item.kind === "review"
            ? deps.findingFixes.waitingOf({
                id: item.id,
                status: item.status,
                runId: run?.id ?? null,
              })
            : null;
        const listed = {
          ...item,
          run,
          effectiveRepository: start.effectiveRepository,
          startBlocker: start.startBlocker,
          changeRequestQueued: queuedItemIds.has(item.id),
          issueChanged: changedItemIds.has(item.id),
          postMergeProblem: problems.get(item.id) ?? null,
          ...childrenOf(deps.splits, item, childStates),
          splitParent: splitParents.has(item.id),
          ...stop,
          continuationWait,
          stopResume: run === null ? "none" : (resuming.get(run.id) ?? "none"),
          findingFixWait: waiting?.wait ?? null,
          findingFixOrigin: waiting?.origin ?? null,
          blockedBy: blockedByOf(deps.splits, item.id, start.startBlocker),
          ...mergeBlocksOf(deps, item, run),
          cautioned: cautioned.has(item.id),
          factoryWait: deps.pullRequestWaits.factoryWaitOf(item, () =>
            deps.runs.listByWorkItem(item.id),
          ),
        };
        return {
          ...listed,
          turn: turnOf(listed, deps.cleanReviews),
          ...deps.lineageOf(item),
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
