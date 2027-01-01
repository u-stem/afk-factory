import type { CommentIntakeHolds } from "@/server/application/comment-intake-holds";
import { commentIntakeOf } from "@/server/application/comment-intake-state";
import {
  continuationBlocksOf,
  type ContinuationWait,
  continuationWaitOf,
} from "@/server/application/continuation-wait";
import type { CiRepairsOf } from "@/server/application/current-ci-repair";
import type { FactoryStop } from "@/server/application/factory-stops";
import { findingSwitchOf } from "@/server/application/finding-fix-hold";
import type { FindingFixHolds } from "@/server/application/finding-fix-holds";
import type { FindingFixProgress } from "@/server/application/finding-fix-progress";
import { judgeAuditRequest } from "@/server/application/judge-audit-request";
import { pendingIssueChanges } from "@/server/application/pending-issue-changes";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { CiRepair } from "@/server/application/ports/ci-repair-store";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FixRereviewStore } from "@/server/application/ports/fix-rereview-store";
import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import type { IssueClosureStore } from "@/server/application/ports/issue-closure-store";
import type {
  IssueIntakeStore,
  IssueLocation,
} from "@/server/application/ports/issue-intake-store";
import type { IssueLeftoverStore } from "@/server/application/ports/issue-leftover-store";
import type { ItemOverviewRepository } from "@/server/application/ports/item-overview-repository";
import type {
  Audited,
  MergedAuditStore,
} from "@/server/application/ports/merged-audit-store";
import type {
  PostMergeRecord,
  PostMergeWatchStore,
} from "@/server/application/ports/post-merge-watch-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  PullRequestIntakeStore,
  PullRequestLocation,
} from "@/server/application/ports/pull-request-intake-store";
import type { RepoConfigIssues } from "@/server/application/ports/repo-config";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemImageRepository } from "@/server/application/ports/work-item-image-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type {
  SplitChildLink,
  WorkItemSplitRepository,
} from "@/server/application/ports/work-item-split-repository";
import type { PullRequestConflicts } from "@/server/application/pull-request-conflicts";
import type { PullRequestWaits } from "@/server/application/pull-request-waits";
import type { QueryBackoff } from "@/server/application/query-backoff";
import {
  type IssueLeftover,
  type IssueLeftoverDeps,
  readIssueLeftover,
} from "@/server/application/read-issue-leftover";
import type {
  OriginItemLink,
  ReviewLink,
  ReviewOriginResolver,
} from "@/server/application/resolve-review-origin";
import { resolveWorkItemStart } from "@/server/application/resolve-work-item-start";
import {
  isHeldByReview,
  type QueuedReviewHold,
} from "@/server/application/review-resolution-hold";
import {
  type BlockableChild,
  readSiblingBlocks,
  withBlockers,
} from "@/server/application/sibling-blocks";
import {
  isAccessBlocked,
  type StartBlocks,
} from "@/server/application/start-blocks";
import {
  type automatedWorkIdle,
  queuedRequestWillStart,
} from "@/server/application/start-conditions";
import {
  type ChangeRequest,
  type ChangeRequestEntry,
  findingPlacementOf,
  isFindingOnly,
} from "@/server/domain/change-request";
import type { CommentIntakeState } from "@/server/domain/comment-intake";
import type { ExtensionIssues } from "@/server/domain/extension-issue";
import { judgeSkippedRereview } from "@/server/domain/finding-fix-rereview";
import type { FindingFixWait } from "@/server/domain/finding-fix-status";
import type { BriefKind } from "@/server/domain/input-brief";
import {
  type InputRequest,
  inputState,
  stopKindOf,
  wasUntouchedAtStop,
} from "@/server/domain/input-request";
import { confirmableRunId } from "@/server/domain/investigation";
import {
  type IssueCloseState,
  issueCloseStateOf,
} from "@/server/domain/issue-closure";
import type { LeftoverIssueAction } from "@/server/domain/issue-leftover";
import type { ItemOverview } from "@/server/domain/item-overview";
import { openPointCount } from "@/server/domain/open-points";
import { patternJudgementPending } from "@/server/domain/pattern-routing";
import {
  type PostMergeDetailState,
  postMergeDetailStateOf,
  postMergeProblemOf,
} from "@/server/domain/post-merge";
import type {
  FactoryWait,
  PullRequestWait,
  PullRequestWaitStop,
} from "@/server/domain/pull-request-wait";
import {
  findingsMayReplace,
  isPullRequestMerged,
  reviewMayRunAfterFix,
} from "@/server/domain/request-outlook";
import { isCanceledMidRun, latestImplementationRun } from "@/server/domain/run";
import type { StartBlocker } from "@/server/domain/start-blocker";
import {
  flowOf,
  followsPullRequest,
  type WorkItem,
  type WorkItemLink,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import type {
  WorkItemImageFailure,
  WorkItemImageSummary,
} from "@/server/domain/work-item-image";
import {
  type ChildrenProgress,
  childrenProgressOf,
} from "@/server/domain/work-item-split";

/** 詳細に出すタスク。実際に使うリポジトリと、着手できない理由と、設定のファイルの形が合わない場所と、拡張リポジトリの悪いファイルを足してある。 */
export type WorkItemDetail = WorkItem & {
  /** 実際に使うリポジトリの正式な表記。決まらなければ null。 */
  readonly effectiveRepository: string | null;
  /** 着手できない理由。着手待ちでないか、着手できれば null。 */
  readonly startBlocker: StartBlocker | null;
  /** 設定のファイルの形が合わない場所と、上限を超えて持たなかった件数。着手できない理由が `invalid_config` のときだけで、ほかは null。 */
  readonly configIssues: RepoConfigIssues | null;
  /** 拡張リポジトリの悪いファイルと、上限を超えて持たなかった件数。着手できない理由が `extension_invalid` のときだけで、ほかは null。 */
  readonly extensionIssues: ExtensionIssues | null;
  /** 進行中、一時停止、入力待ちから中止したか(`isCanceledMidRun`。PR を作る側の最新の実行と、開いた入力待ちの止まりで決める)。画面が、プロダクトとリポジトリを変えられないかを決めるのに使う。 */
  readonly canceledMidRun: boolean;
  /** まだ始まっておらず、ファクトリーによるパターンの判断を待っているか(`patternJudgementPending`)。判断を試みて選べなかったタスクは、偽になる。画面が、ファクトリーに任せる欄を入れて開くかを決めるのに使う。 */
  readonly patternJudgementPending: boolean;
  /**
   * 開いた入力待ちの止まり。入力待ちのタスクだけが持つ。ほかは null。
   * `id` は、「続ける」に添える止まりの ID。`state` は、人の答えを待っているか(`unanswered`)、答えた後で枠を待っているか(`queued`)。
   * `completable` は、画面が「変更不要で完了にする」を出すか。人の答えを待っていて、止まったときに作業のフォルダが手つかずだったとき(`wasUntouchedAtStop`)だけ真になる。
   * 止まりの事実の写しから決める安い判定なので、完了にしてよいかの判定ではない。判定は、サーバーが git の今の状態で行う(`createCompleteNoChange`)。
   * `stopKind` は、止まりの種類(`stopKindOf`)。一覧の行と同じ決めで、答えた後は null。画面が、終えるための操作を先に出すかを決めるのに使う。
   * 事実(`facts`)、エージェントの最後の文(`agentMessage`)、渡した補足(`note`)も持つ。エージェントの文と事実のパスは、信頼しない文である。
   * 画面と CLI が、「続ける」を出すかと、送る止まりと、止まりの中身を決めるのに使う。MCP の入口の `get_work_item` には出さない(任せる間は `get_waiting_result` が返す)。
   */
  readonly inputRequest:
    | (InputRequest & {
        readonly state: "unanswered" | "queued";
        readonly completable: boolean;
        readonly stopKind: BriefKind | null;
      })
    | null;
  /**
   * 並んでいる修正依頼(実行を始めていない、取り下げていない依頼)。なければ null。
   * `willStart` は、今の状態で始まるか(`queuedRequestWillStart`)。ファクトリーが並べた、衝突の解消だけか落ちた CI の修正だけの依頼は、レビューの指摘の扱いが決まるのを待つ間も偽にする。指摘だけの依頼は、設定かラベルのために始めない間も偽にする。画面と CLI が、衝突の知らせを、頼む操作と一緒に出すかを決めるのに使う。MCP の入口には、並んでいるかだけを出す(`changeRequestQueued`)。
   */
  readonly changeRequest: {
    readonly entries: readonly ChangeRequestEntry[];
    readonly requestedAt: Date;
    readonly willStart: boolean;
    /** 依頼を止めているものと、それを解く側(`PullRequestWaits.requestWaitOf`)。枠を待つだけなら null。`pullRequestWait` が、レビューの待ちを先に言うときも、依頼の理由を読めるように持つ。 */
    readonly wait: PullRequestWaitStop | null;
    /** 並んだ依頼に、この後起こりうること。`afktory show` の「次に」の行が、文を選ぶのに使う。MCP の入口には出さない。 */
    readonly outlook: {
      /** PR がマージ済みなので、依頼を始めないか(`isPullRequestMerged`)。 */
      readonly neverStarts: boolean;
      /** 依頼の中身が、レビューの指摘に差し替わりうるか(`findingsMayReplace`)。 */
      readonly mayBecomeFindings: boolean;
      /** 確認待ちのレビューに指摘があり、この依頼が並んでいる間は、足さずに待たせるか(`findingPlacementOf`)。 */
      readonly keepsFindingsWaiting: boolean;
      /** 依頼の修正が終わった後に、レビューが始まりうるか(`reviewMayRunAfterFix`)。 */
      readonly reviewMayFollow: boolean;
    };
    /** 人が「衝突の解消を依頼」で頼み直しても、止めているものと、それを解く側(`PullRequestWaits.askedWaitOf`)。枠を待つだけなら null。画面と CLI の衝突の知らせが、いつ始まるかの文を選ぶのに使う。MCP の入口には出さない。 */
    readonly askedWait: PullRequestWaitStop | null;
  } | null;
  /**
   * 動いているか、一時停止している修正。修正の実行でないときと、動いていないときは null。
   * `reviewMayFollow` は、修正が終わった後に、レビューが始まりうるか(`reviewMayRunAfterFix`)。`afktory show` の「次に」の行が使う。MCP の入口には出さない。
   */
  readonly runningFix: { readonly reviewMayFollow: boolean } | null;
  /**
   * GitHub のコメントの受け取りの状態。確認待ちで、初期設定でなく、PR を持つタスクだけが持つ。ほかは null。
   * 画面が、止めている理由を出すのに使う。MCP の入口には出さない。
   */
  readonly commentIntake: CommentIntakeState | null;
  /**
   * GitHub への問い合わせが回数の上限に当たり、控えている間に、受け取りを再開する時刻(UTC のミリ秒)。
   * 受け取りの状態が `active` で、まだ控えている間だけ持つ。止めている(`paused_*`)間と、対象でないタスク、控えていないときは null。
   * 画面と CLI が、受け取りを待っていることを出すのに使う。MCP の入口には出さない。
   */
  readonly commentIntakeResumesAtMs: number | null;
  /**
   * 「完了にする」を受けられるときの、人が見た実行(最新の実行)の ID。受けられなければ null。
   * 確認待ちの調査とレビューの結果と、マージのコミットの CI の失敗か、終わらないまま長さが過ぎた実装のタスクが持つ。画面は、この ID を完了にする操作に添える。MCP の入口の `get_work_item` には出さない(任せる間は `get_waiting_result` が返す)。
   */
  readonly confirmRunId: string | null;
  /**
   * 設計でサブタスクに分けた親(分割の行を持つ親)か。中止にした親も真である。
   * 画面が、「やり直す」を置かないのに使う。サブタスクに分けた親は、どの入口からもやり直せない(`createRetryWorkItem`)。MCP の入口には出さない。
   */
  readonly splitParent: boolean;
  /**
   * 設計でサブタスクに分けた親の、分割の記録。分ける案を書いた設計の実行と、人が承認した時刻と、そのときに見ていた設計の指紋。分けていなければ null。
   * 画面と `afktory show` と MCP の入口が、承認したことを出すのに使う。MCP の入口には、時刻だけを出す。
   */
  readonly split: {
    readonly runId: string;
    readonly approvedAt: Date;
    readonly approvedDigest: string;
  } | null;
  /**
   * 設計で分けたサブタスクの、親へのリンクと、このサブタスクの順番。分けたサブタスクでないときと、親を削除したとき(ごみ箱を含む)は null。
   * 画面と `afktory show` と MCP の入口が、親へたどるのに使う。MCP の入口には、親の番号だけを出す。
   */
  readonly parent: (WorkItemLink & Pick<SplitChildLink, "order">) | null;
  /**
   * 設計で分けたサブタスクを、今止めている前のサブタスク(`blockedBy`)と、このサブタスクが止めているサブタスク(`blocking`)。決めるのは `siblingBlocksOf` である。分けたサブタスクでなければ null。
   * 親を削除しても、前のサブタスクを待つことは変わらないので、`parent` とは別の欄にする。
   * 画面と `afktory show` が、何を待っているかを出し、そのタスクへたどるのに使う。MCP の入口には出さない(着手できない理由と、親のサブタスクから読める)。
   */
  readonly siblingBlocks: {
    readonly blockedBy: readonly (WorkItemLink & {
      /** ごみ箱にあるか。ごみ箱のタスクは、詳細を開けない。 */
      readonly deleted: boolean;
      /** PR がマージされて、もう止めていないか。 */
      readonly merged: boolean;
    })[];
    readonly blocking: readonly WorkItemLink[];
  } | null;
  /**
   * 設計でサブタスクに分けた親のサブタスク。順番の順で、ごみ箱のサブタスクも含む(`deleted`)。今止まっているサブタスクは、止めているタスクの番号(`blockedBy`)を持つ。分けていなければ空。
   * 画面と `afktory show` と MCP の入口が、サブタスクの状態と順番を出し、サブタスクへたどるのに使う。MCP の入口には、サブタスクの番号だけを出す。
   */
  readonly children: readonly BlockableChild[];
  /**
   * 設計でサブタスクに分けた親の、サブタスクの進み具合(`childrenProgressOf`)。ごみ箱のサブタスクは、分母に入れ、分子に入れない。分けていなければ null。
   * 画面と `afktory show` が、「2 / 4 完了」を出すのに使う。MCP の入口には出さない(ごみ箱にないサブタスクは番号を引けば読め、ごみ箱のサブタスクは数 `trashedChildCount` で読める)。
   */
  readonly childrenProgress: ChildrenProgress | null;
  /**
   * PR の確認待ちのタスクの PR が、既定のブランチと衝突しているか。調査のタスクは、PR を持たないので、常に偽。
   * 画面と CLI が、マージできないことと、直し方を出すのに使う。MCP の入口の `get_work_item` も返す。
   */
  readonly pullRequestConflicting: boolean;
  /**
   * 確認待ちのタスクと、CI の失敗を直す実行が動いているか止まっているタスクの、今の PR の CI の失敗。先頭のコミットごとに1つで、新しい順。ほかの状態では空。
   * 値だけで、CI のログの文も、エージェントの文も持たない。
   * 画面と CLI が、原因と、ファクトリーがしたことを出すのに使う。MCP の入口には出さない(人の出番の `pull_request_ci_failed` で知らせる)。
   */
  readonly ciRepairs: readonly Pick<
    CiRepair,
    "headSha" | "state" | "cause" | "reason" | "rerun"
  >[];
  /**
   * PR の確認待ちのタスクの PR の本文に、マージの前に人が決める点が並んでいる数(`openPointCount`)。ほかの状態と、点がないときは 0。
   * ファクトリーが書いた本文の控えから数える。人が GitHub で書き換えた分は、数えない。
   * 画面と CLI が、マージの前に答えを決めるよう伝えるのに使う。MCP の入口には出さない。
   */
  readonly openPointCount: number;
  /**
   * タスクの元になった GitHub の Issue。追加元が `github_issue` で、記録が結ばれているときだけ持つ。ほかは null。
   * タスクを完全に消した後の記録は結ばれていないが、そのタスクはもう読めない。
   * 画面と CLI が、Issue へのリンクを出すのに使う。MCP の入口には出さない。
   * `changes` は、足した後に見つけた、本文の編集とコメントの追加で、確認済みにしていないもの。ないときと、終わったタスクは null。
   * 時刻と数だけで、本文もコメントの文も、書いた人も持たない。`latestAt` は、編集とコメントのうち、いちばん新しい時刻。
   */
  readonly issue:
    | (Pick<IssueLocation, "repository" | "number" | "url"> & {
        readonly changes: {
          readonly bodyEditedAt: Date | null;
          readonly newComments: number;
          readonly latestAt: Date;
        } | null;
      })
    | null;
  /**
   * レビューのタスクがレビューする PR か、監査のタスクが見直した PR。ほかのタスクは null。
   * レビューのタスク(追加元が `github_pull_request`)は、記録が結ばれているときだけ持つ。タスクを完全に消した後の記録は結ばれていないが、そのタスクはもう読めない。
   * 監査のタスク(追加元が `audit`)は、PR を作ったタスクをごみ箱に入れても持つ。完全に消して、その実行の記録がなくなると、null になる。
   * 画面と CLI が、PR へのリンクを出すのに使う。MCP の入口には出さない。
   */
  readonly pullRequest: Pick<
    PullRequestLocation,
    "repository" | "number" | "url"
  > | null;
  /**
   * 中止のタスクが、中止になった理由のうち、ファクトリーが決めたもの。
   * 着手する前に、元の Issue が閉じられて中止になったタスクは `issue_closed`、元の PR が閉じられて中止になったレビューのタスクは `pr_closed`。ラベルの付け直しで新しいタスクができた PR の、前のタスクを着手して中止になったレビューのタスクは `pr_taken`。ほかは null(中止でないタスクと、利用者が中止したタスク、ファクトリーが作った PR を閉じて中止になったタスク)。
   * 画面と CLI が、中止の理由を出すのに使う。MCP の入口には出さない。
   */
  readonly cancelReason: "issue_closed" | "pr_closed" | "pr_taken" | null;
  /**
   * 着手待ちのレビューのタスクが、再レビューを待っているときの、きっかけ。`reply` は指摘への返信、`relabel` はラベルの付け直し。
   * 着手待ちでないタスクと、再レビューを待っていないタスクは null。
   * 画面と CLI が、再レビューを待っていることを出すのに使う。MCP の入口には出さない。
   */
  readonly rereviewPending: "reply" | "relabel" | "fix" | null;
  /**
   * 確認待ちのレビューのタスクに、実行の間に受けたラベルの付け直しが残っていて、レビューの投稿が片づくのを待っているか。
   * 「PR のレビュー」と「レビューの投稿」の両方が入っているときだけ真である。投稿が切れていれば、付け直しは、すぐ再レビューを始める。
   * 画面と CLI が、再レビューを待っていることを出すのに使う。MCP の入口には出さない。
   */
  readonly relabelKept: boolean;
  /**
   * 確認待ちのレビューのタスクが、指摘の修正かその後の再レビューを待っているときの、待っているもの。値の意味は、`FindingFixWait` の定義にある。ほかは null。
   * 待っている間は、人の出番ではない。画面と CLI が、待っていることを出す。MCP の入口には出さない。
   */
  readonly findingFixWait: FindingFixWait | null;
  /**
   * 答えた後の入力待ちか、「再開」か承認の後の一時停止の、続きを止めているファクトリー全体の理由(`continuationWaitOf`)。枠を待つだけのときと、ほかは null。
   * 一覧の同じ欄と、同じ答えである。画面と CLI が、いつ始まるかの文を選ぶのに使う。MCP の入口には出さない。
   */
  readonly continuationWait: ContinuationWait | null;
  /** PR の確認待ちのタスクが、ファクトリーが進めるのを待っているときの、待っているものと、レビューのタスクの番号。一覧の同じ欄と、同じ答えである。ほかは null。MCP の入口には出さない。 */
  readonly factoryWait: FactoryWait | null;
  /**
   * PR の確認待ちのタスクの PR が、レビューと修正依頼の何を待ち、何が止めていて、次に動くのが人かファクトリーか(`PullRequestWaits.waitOf`)。
   * 待つものがないときと、確認待ちでないタスクと、初期設定のタスクは null。確かめられる PR の一覧(`checkablePullRequests`)と、同じ答えである。MCP の入口には出さない。
   */
  readonly pullRequestWait: PullRequestWait | null;
  /**
   * 完了のタスクが、完了になった理由のうち、人の選びかファクトリーが決めたもの。
   * 入力待ちから「変更不要で完了にする」で完了にしたタスクは `no_change_needed`(状態の履歴の最後の理由で決める)。
   * 同じ操作か、結果の確認を、MCP の入口から行ったタスクは `no_change_needed_over_mcp` か `confirmed_over_mcp`。MCP のほかの入口で確認したタスクは null。
   * 元の PR がマージされたか、マージされずに閉じられて、ファクトリーが完了にしたレビューのタスクは `pr_merged` か `pr_closed`(同じく、履歴の最後の理由)。
   * レビューが何も見つけず、GitHub に書き終えて、ファクトリーが完了にしたレビューのタスクは `review_clean`(同じく、履歴の最後の理由)。
   * 直しが軽かったので、再レビューを省いて、ファクトリーが完了にしたレビューのタスクは `review_nits_fixed`(同じく、履歴の最後の理由)。
   * 「問題なし」で、ファクトリーが確認待ちを通さずに完了にした監査(追加元が `audit`)のタスクは `audit_clean`(同じく、履歴の最後の理由)。
   * 指摘をすべて記録して、ファクトリーが確認待ちを通さずに完了にした監査のタスクは `audit_recorded`(同じく、履歴の最後の理由)。
   * ほかは null(完了でないタスクと、ファクトリーが作った PR のマージや調査の確認で完了にしたタスク)。
   * 画面と CLI が、完了の理由を出すのに使う。MCP の入口には出さない。
   */
  readonly doneReason:
    | "no_change_needed"
    | "no_change_needed_over_mcp"
    | "confirmed_over_mcp"
    | "pr_merged"
    | "pr_closed"
    | "review_clean"
    | "review_nits_fixed"
    | "audit_clean"
    | "audit_recorded"
    | null;
  /**
   * 変更不要で完了にしたタスクの、元の Issue の扱い。人が閉じないと選んだ(`keep_open`)、閉じる予定で済んでいない(`pending`)、閉じた(`closed`)、閉じられなかった(`failed`)。
   * 元が Issue でないタスクと、ほかの完了と、完了でないタスクは null。
   * 画面と CLI が、完了の理由の2文目を出すのに使う。MCP の入口には出さない。
   */
  readonly issueClose: IssueCloseState | null;
  /**
   * PR のマージで完了したタスクの、元の Issue が残っていることの知らせ。状態、ファクトリーが閉じてよいか、PR に入れなかった部分を持つ。
   * 知らせるものがないタスク(開いていると読めたことがない、Issue が閉じた、残すと決めた、マージで完了したタスクでない)は null。
   * 入れなかった部分の文は、エージェントが書いた信頼しない文である。
   * CLI が、残っていることと、入れなかった部分を出すのに使う。人の出番には数えない。MCP の入口には出さない。
   */
  readonly issueLeftover: IssueLeftover | null;
  /**
   * 完了のタスクの、マージの後に残った元の Issue を、MCP の入口が閉じると選んだ(`close`)か、開いたまま残すと選んだ(`keep`)こと。
   * ほかの入口が選んだときと、選んでいないときと、完了でないタスクは null。
   * 画面と CLI が、そのことを利用者に伝えるのに使う。MCP の入口には出さない。
   */
  readonly issueDecidedOverMcp: LeftoverIssueAction | null;
  /**
   * ファクトリーが作った PR のタスクが、その PR のレビューのタスクを持つとき、そのタスクへのリンク(いちばん新しい、削除していないタスク)。ほかは null。
   * 画面と `afktory show` が、レビューへのリンクと状態を出すのに使う。MCP の入口には出さない(レビューの結果を返さないため)。
   */
  readonly review:
    (ReviewLink & { readonly findingFixWait: FindingFixWait | null }) | null;
  /**
   * ファクトリーが作った PR のタスクが、マージした PR の監査のタスクを持つとき、そのタスクへのリンク。ほかは null。
   * マージした PR は、いちばん新しいマージの実行の PR で、監査を足した理由(自動か、人が頼んだか)は問わない。
   * 監査のタスクを完全に消したときと、削除の印を付けたときも null。
   * 画面と `afktory show` が、監査へのリンクと状態を出すのに使う。MCP の入口には出さない(監査の結果を返さないため)。
   */
  readonly audit: {
    readonly id: string;
    readonly number: number;
    readonly status: WorkItemStatus;
  } | null;
  /**
   * 人が「監査する」で、このタスクのマージした PR の監査を頼めるか(`judgeAuditRequest`)。
   * タスクが完了で、マージした PR を持ち、まだ監査しておらず、PR のリポジトリが、生きているプロダクトの、ちょうど1つのリポジトリに当たるときだけ真である。
   * 設定の「マージした PR の監査」には従わない。人が押すことが、この1件の同意だからである。
   * 画面と `afktory show` が、頼む操作を出すかを決めるのに使う。サーバーが決める。MCP の入口の `get_work_item` も返す。
   */
  readonly auditRequestable: boolean;
  /**
   * 人が「もう一度レビューする」で、省いた再レビューを頼めるか。
   * 直しが軽くて再レビューを省き、完了にしたままのタスク(`doneReason` が `review_nits_fixed`)で、PR の今のレビューで、「PR のレビュー」と「指摘の自動修正」が入っていて、PR の終わりを記録していないときだけ真である。
   * 記録だけから決める。PR の今の姿は、頼まれたときに GitHub で確かめる(`createRequestRereview`)。
   * 画面と `afktory show` が、頼む操作を出すかを決めるのに使う。サーバーが決める。MCP の入口の `get_work_item` も返す。
   */
  readonly rereviewRequestable: boolean;
  /**
   * レビューのタスクと、マージした PR の監査(追加元が `audit`)のタスクが持つ、その PR を作ったタスクへのリンク。
   * レビューのタスクは、ファクトリーが作った PR でなければ null。監査のタスクは、PR を作ったタスクを削除していれば null。ほかのタスクは null。
   * 画面と `afktory show` が、元のタスクへのリンクを出すのに使う。画面は、監査の指摘から足す不具合のタスクの、原因にも使う。MCP の入口には出さない。
   */
  readonly originItem: OriginItemLink | null;
  /**
   * 不具合のタスクが、原因として結んだタスクへのリンク。結んでいなければ、結んだタスクを削除していれば null。
   * 画面と `afktory show` と MCP の入口が使う。削除したタスクは指さない。
   */
  readonly cause: WorkItemLink | null;
  /**
   * このタスクを原因として結んだ不具合のタスクへのリンク。古い順。削除したタスクは含めない。
   * 実装の流れのタスクだけが持つ。ほかは空。画面と `afktory show` と MCP の入口が使う。
   */
  readonly defects: readonly WorkItemLink[];
  /**
   * マージした PR の、マージのコミットの CI の様子(`PostMergeDetailState`)。
   * 待っている(`waiting`)、終わらないまま長さが過ぎた(`pending`)、決まった結果(`passed`、`failed`、`none`)、失敗したが見張っていない(`failed_unwatched`)のどれか。
   * 結果が決まっていなくて、CI を待つ状態でもないタスク(マージを取り込んでいないものと、結果を決めずに完了にしたもの)は null。
   * 画面が知らせの帯と状態のラベルを決めるのと、`afktory show` が「マージ後」の行を出すのに使う。MCP の入口には出さない(人の出番の `post_merge_problem` で知らせる)。
   */
  readonly postMerge: PostMergeDetailState | null;
  /** 今のタイトルと説明からまとめた要点。まだないか、まとめた後に文が変わったか、説明が短ければ null。画面が、説明の全文の前に出すのに使う。MCP の入口には出さない。 */
  readonly overview: ItemOverview | null;
  /** 付けた画像。並び順で、中身は含まない。画面が、画像を読んで並べるのに使う。MCP の入口には出さない。 */
  readonly images: readonly WorkItemImageSummary[];
  /** Issue から取り込めなかった画像の、理由ごとの枚数。画面が、欠けた画像があることを出すのに使う。MCP の入口には出さない。 */
  readonly imageFailures: readonly WorkItemImageFailure[];
};

// リポジトリを、今も登録しているか。マージの後の見張り(`createWatchMergedPullRequests`)と同じく、名前の大文字と小文字を区別しない。
function isRegistered(
  repository: string | undefined,
  products: Pick<ProductRepository, "listRegisteredRepositories">,
): boolean {
  const name = repository?.toLowerCase();
  return products
    .listRegisteredRepositories()
    .some((registered) => registered.fullName.toLowerCase() === name);
}

// 元の Issue。Issue から足したタスクだけが持つ。
function issueOf(
  item: WorkItem,
  found: IssueLocation | undefined,
  store: Pick<IssueIntakeStore, "findChanges">,
): WorkItemDetail["issue"] {
  if (item.source !== "github_issue" || found === undefined) return null;
  return {
    repository: found.repository,
    number: found.number,
    url: found.url,
    changes: changesOf(item, store),
  };
}

// 確認済みにしていない、元の Issue の変化。知らせるかの決めは、一覧と人の出番と同じ関数にある。
function changesOf(
  item: WorkItem,
  store: Pick<IssueIntakeStore, "findChanges">,
): NonNullable<WorkItemDetail["issue"]>["changes"] {
  return pendingIssueChanges(item.status, store.findChanges(item.id));
}

// レビューする PR か、監査が見直した PR。`audited` は、監査のタスクだけが持つ。
function pullRequestOf(
  source: WorkItem["source"],
  found: PullRequestLocation | undefined,
  audited: Audited | undefined,
): WorkItemDetail["pullRequest"] {
  if (audited !== undefined) return audited.pullRequest;
  if (source !== "github_pull_request" || found === undefined) return null;
  return { repository: found.repository, number: found.number, url: found.url };
}

// 中止のタスクの、ファクトリーが決めた理由。Issue から足したタスクは Issue が閉じられたため、PR から足したタスクは PR が閉じられたため。
function cancelReasonOf(
  item: WorkItem,
  deps: {
    readonly issues: Pick<IssueIntakeStore, "wasCanceledForClosedIssue">;
    readonly pullRequests: Pick<
      PullRequestIntakeStore,
      "pullRequestCancelReason"
    >;
  },
  id: string,
): WorkItemDetail["cancelReason"] {
  if (item.status !== "canceled") return null;
  if (deps.issues.wasCanceledForClosedIssue(id)) return "issue_closed";
  return item.source === "github_pull_request"
    ? deps.pullRequests.pullRequestCancelReason(id)
    : null;
}

// 人の判断で完了にしたタスクの、出す理由。MCP の入口からの判断は、言い分ける。出す理由がなければ undefined。
function decidedDoneReasonOf(
  last: ReturnType<WorkItemRepository["lastStatusChange"]>,
): WorkItemDetail["doneReason"] | undefined {
  const overMcp = last?.entry === "mcp";
  switch (last?.reason) {
    case "no_change_needed":
      return overMcp ? "no_change_needed_over_mcp" : "no_change_needed";
    case "confirmed":
      return overMcp ? "confirmed_over_mcp" : null;
    default:
      return undefined;
  }
}

// 完了のタスクの、人の選びかファクトリーが決めた理由。履歴の最後の1行で決める。
// PR のマージで完了にした理由と、指摘がなくて完了にした理由は、PR から足したレビューのタスクだけが持つ。ファクトリーが作った PR のマージは、含めない。
// 「問題なし」と、ファクトリー側の指摘を記録して完了にした理由は、追加元が `audit` のタスクだけが持つ。人が完了にした監査(`confirmed`)は、含めない。
function doneReasonOf(
  item: WorkItem,
  deps: { readonly repository: Pick<WorkItemRepository, "lastStatusChange"> },
): WorkItemDetail["doneReason"] {
  if (item.status !== "done") return null;
  const last = deps.repository.lastStatusChange(item.id);
  const decided = decidedDoneReasonOf(last);
  if (decided !== undefined) return decided;
  const reason = last?.reason;
  if (item.source === "audit") {
    return reason === "audit_clean" || reason === "audit_recorded"
      ? reason
      : null;
  }
  return item.source === "github_pull_request" &&
    (reason === "pr_merged" ||
      reason === "pr_closed" ||
      reason === "review_clean" ||
      reason === "review_nits_fixed")
    ? reason
    : null;
}

// 省いた再レビューを、人が頼めるか。頼まれたときの記録だけの確かめと同じ関数で決め、PR が終わったと分かっているタスクを除く。
function isRereviewRequestable(
  id: string,
  deps: {
    readonly fixRereviews: Pick<FixRereviewStore, "findSkipped">;
    readonly settings: Pick<FactorySettingsRepository, "get">;
  },
): boolean {
  const skipped = deps.fixRereviews.findSkipped(id);
  return (
    skipped !== undefined &&
    !skipped.pullRequestEnded &&
    judgeSkippedRereview({
      settings: deps.settings.get(),
      currentReview: skipped.currentReview,
    }) === null
  );
}

const linkOf = ({ id, number, title, status }: WorkItemLink): WorkItemLink => ({
  id,
  number,
  title,
  status,
});

// 分けたサブタスクの、親へのリンクと、このサブタスクの順番と、止めているタスクと止められているタスク。親を削除していれば(ごみ箱を含む)、親は null(`findById` は削除したタスクを返さない)。
function childFieldsOf(
  id: string,
  deps: Pick<Deps, "splits" | "repository">,
): Pick<WorkItemDetail, "parent" | "siblingBlocks"> {
  const blocks = readSiblingBlocks(deps.splits, id);
  if (blocks === undefined) return { parent: null, siblingBlocks: null };
  const { parentId, order, blockedBy, blocking } = blocks;
  const parent = deps.repository.findById(parentId);
  return {
    parent: parent === undefined ? null : { ...linkOf(parent), order },
    siblingBlocks: {
      blockedBy: blockedBy.map((child) => ({
        ...linkOf(child),
        deleted: child.deleted,
        merged: child.merged,
      })),
      blocking: blocking.map(linkOf),
    },
  };
}

// 不具合のタスクの、原因のタスクへのリンク。結んだタスクを削除していれば、指さない(`findById` は削除したタスクを返さない)。
function causeOf(
  item: WorkItem,
  repository: Pick<WorkItemRepository, "findById">,
): WorkItemDetail["cause"] {
  if (item.causedBy == null) return null;
  const cause = repository.findById(item.causedBy);
  return cause === undefined
    ? null
    : {
        id: cause.id,
        number: cause.number,
        title: cause.title,
        status: cause.status,
      };
}

// 元のタスクの、マージした PR の監査へのリンク。削除の印のある監査と、完全に消した監査は、指さない(`findById` は削除したタスクを返さない)。
function auditLinkOf(
  judged: ReturnType<typeof judgeAuditRequest>,
  repository: Pick<WorkItemRepository, "findById">,
): WorkItemDetail["audit"] {
  if (judged.kind !== "audited") return null;
  const found = repository.findById(judged.workItemId);
  return found === undefined
    ? null
    : { id: found.id, number: found.number, status: found.status };
}

// レビューする PR か、監査が見直した PR を、作ったタスクへのリンク。監査の元のタスクを削除していれば、指さない(`findById` は削除したタスクを返さない)。
function originItemOf(
  item: WorkItem,
  target: Parameters<ReviewOriginResolver["originItemOf"]>[0],
  audited: Audited | undefined,
  deps: {
    readonly repository: Pick<WorkItemRepository, "findById">;
    readonly reviewLinks: Pick<ReviewOriginResolver, "originItemOf">;
  },
): OriginItemLink | null {
  if (item.kind === "review") return deps.reviewLinks.originItemOf(target);
  const origin =
    audited === undefined
      ? undefined
      : deps.repository.findById(audited.workItemId);
  return origin === undefined
    ? null
    : { id: origin.id, number: origin.number, title: origin.title };
}

// 付け直しが、レビューの投稿の片づくのを待つ設定か。
function postingOn(settings: {
  readonly pullRequestReview: boolean;
  readonly pullRequestReviewPosting: boolean;
}): boolean {
  return settings.pullRequestReview && settings.pullRequestReviewPosting;
}

// タスクと最新の実行が、ともに進行中か、ともに一時停止のときの、その実行を始めた依頼の中身。
function runningFixEntriesOf(
  item: WorkItem,
  latest: Run | undefined,
  changeRequests: Pick<ChangeRequestRepository, "findByRunId">,
): readonly ChangeRequestEntry[] | undefined {
  if (item.status !== "running" && item.status !== "paused") return undefined;
  return latest?.result === item.status
    ? changeRequests.findByRunId(latest.id)?.entries
    : undefined;
}

// 続きを待っているかを決める事実。`open` は開いた止まりで、`newestRun` は、修正の実行も含めた最新の実行。
function continuationFactsOf(
  item: WorkItem,
  open: InputRequest | undefined,
  newestRun: Run | undefined,
): Parameters<typeof continuationWaitOf>[0] {
  return {
    status: item.status,
    inputState: open === undefined ? null : inputState(open),
    run: newestRun ?? null,
  };
}

/** 詳細に出す値を読む相手。 */
type Deps = {
  readonly repository: WorkItemRepository;
  readonly products: Pick<
    ProductRepository,
    "findById" | "listRegisteredRepositories" | "findRepository"
  >;
  readonly runs: Pick<RunRepository, "listByWorkItem" | "prBodies">;
  /** 説明の要点を読む。 */
  readonly itemOverviews: Pick<ItemOverviewRepository, "find">;
  /** 付けた画像と、取り込めなかった画像の記録を読む。 */
  readonly images: Pick<WorkItemImageRepository, "list" | "listFailures">;
  /** タスクが、設計でサブタスクに分けた親か、分けたサブタスクかを見て、親とサブタスクへのリンクを読む。 */
  readonly splits: Pick<
    WorkItemSplitRepository,
    "findByParent" | "findParentOf" | "listChildLinks"
  >;
  /** マージした PR の監査と、監査が見直した PR を作ったタスクを探す保存先。 */
  readonly audits: Pick<MergedAuditStore, "findCandidate" | "findAudited">;
  /** 入力待ちから中止したタスクを、開いた止まりで見分ける。 */
  readonly inputRequests: Pick<InputRequestRepository, "findOpen">;
  /** 変更不要で完了にしたタスクの、元の Issue を閉じる予定を読む保存先。 */
  readonly closures: Pick<IssueClosureStore, "findByWorkItem">;
  /** マージで完了したタスクの、元の Issue が残っていないかの記録を読む保存先。 */
  readonly leftovers: Pick<IssueLeftoverDeps["leftovers"], "findTarget"> &
    Pick<IssueLeftoverStore, "decisionOf">;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    "findQueued" | "findByRunId" | "listMarksByPullRequest"
  >;
  /** タスクの元になった Issue を読む保存先。 */
  readonly issues: Pick<
    IssueIntakeStore,
    "findByWorkItem" | "wasCanceledForClosedIssue" | "findChanges"
  >;
  /** マージの後の CI の記録を読む保存先。 */
  readonly postMerge: Pick<PostMergeWatchStore, "findRecord">;
  /** タスクの元になった PR を読む保存先。 */
  readonly pullRequests: Pick<
    PullRequestIntakeStore,
    "findByWorkItem" | "pullRequestCancelReason"
  >;
  readonly blocks: Pick<StartBlocks, "get" | "reasonOf">;
  /** 並んでいる指摘だけの依頼の、ラベルの確かめの結果。 */
  readonly findingHolds: Pick<FindingFixHolds, "labelOf">;
  /** ファクトリーが並べた衝突の解消か CI の修正だけの依頼を、PR のレビューのために待たせるか。着手の確かめと同じものを渡す。 */
  readonly reviewHold: QueuedReviewHold;
  /** 先頭が違うために、受け取りを止めているタスクの印。 */
  readonly holds: Pick<CommentIntakeHolds, "holdOf">;
  /** PR が既定のブランチと衝突している、PR を作った実行の印。 */
  readonly conflicts: Pick<PullRequestConflicts, "has">;
  /** 問い合わせの回数の上限に当たったために、問い合わせを控えている時刻。 */
  readonly backoff: Pick<QueryBackoff, "untilMs">;
  /** 人が頼んでいない作業を、今は始められない理由(`automatedWorkIdle`)。始められれば undefined。 */
  readonly automatedIdle: () => ReturnType<typeof automatedWorkIdle>;
  /** 新しい作業を始めない、ファクトリー全体の理由(`factoryStopsOf`)。引数は、人が頼んだ作業か。 */
  readonly factoryStops: (humanWork: boolean) => readonly FactoryStop[];
  /** 元のタスクとレビューのタスクを、互いに引く関数。 */
  readonly reviewLinks: ReviewOriginResolver;
  /** 付け直しが、レビューの投稿を待つかを決める設定。 */
  readonly settings: Pick<FactorySettingsRepository, "get">;
  /** 確認待ちのレビューのタスクが、指摘の修正を待っているかを決める読み。 */
  readonly findingFixes: Pick<FindingFixProgress, "waitOf">;
  /** 確認待ちの PR と、並んでいる修正依頼が待っているものの読み。一覧と、確かめられる PR の一覧と、同じものを渡す。 */
  readonly pullRequestWaits: PullRequestWaits;
  /** PR の、CI の失敗を読む。 */
  readonly ciRepairsOf: CiRepairsOf;
  /** 省いて完了にした再レビューを読む保存先。 */
  readonly fixRereviews: Pick<FixRereviewStore, "findSkipped">;
  readonly clock: Clock;
};

// 効いているプロダクトのリポジトリ。プロダクトが未定か、消えていれば undefined(消したプロダクトは、`effectiveProductId` が null になる)。
function repositoriesOf(
  item: WorkItem,
  products: Deps["products"],
): readonly string[] | undefined {
  return item.effectiveProductId === null
    ? undefined
    : products
        .findById(item.effectiveProductId)
        ?.repositories.map((repository) => repository.fullName);
}

// 元のタスクから見たレビューに、レビューが待っているものを足す。レビューの結果の実行は、いちばん新しい実行である。
// レビューのタスクは、レビューへのリンクではなく、元のタスクへのリンクを持つ(`originItemOf`)。
function reviewOf(
  item: WorkItem,
  runs: readonly Run[],
  deps: Pick<Deps, "reviewLinks" | "findingFixes" | "runs">,
): WorkItemDetail["review"] {
  if (item.kind === "review") return null;
  const review = deps.reviewLinks.reviewOf(item, runs);
  if (review === null) return null;
  return {
    ...review,
    findingFixWait: deps.findingFixes.waitOf({
      id: review.id,
      status: review.status,
      runId: deps.runs.listByWorkItem(review.id)[0]?.id ?? null,
    }),
  };
}

function inputRequestOf(
  item: WorkItem,
  open: InputRequest | undefined,
  runs: readonly Run[],
): WorkItemDetail["inputRequest"] {
  if (item.status !== "awaiting_input" || open === undefined) return null;
  const state = inputState(open);
  const startSha = runs.find((run) => run.id === open.runId)?.startSha ?? null;
  const unanswered = state === "unanswered";
  return {
    ...open,
    state,
    completable: unanswered && wasUntouchedAtStop(open.facts, startSha),
    stopKind: unanswered ? stopKindOf(open, startSha) : null,
  };
}

// レビューの指摘だけの依頼は、設定が入っていて、ラベルを確かめて付いているときだけ始まる(`revisionCandidates`)。
function isFindingFixReady(
  request: ChangeRequest,
  { settings, findingHolds }: Pick<Deps, "settings" | "findingHolds">,
): boolean {
  return (
    !isFindingOnly(request.entries) ||
    findingSwitchOf(request, { settings: settings.get(), findingHolds }) ===
      undefined
  );
}

// 修正の後の見通しを決めるのに読む、レビューのタスクの事実。
// 付け直しの再レビューは、「PR のレビュー」が切れている間は始まらないので、残っていないものとして扱う。
function reviewFactsOf(
  review: WorkItemDetail["review"],
  deps: Pick<Deps, "pullRequests" | "settings">,
) {
  return review === null
    ? null
    : {
        ...review,
        relabelKept:
          deps.settings.get().pullRequestReview &&
          deps.pullRequests.findByWorkItem(review.id)?.relabelKept === true,
      };
}

// 並んでいる修正依頼と、この後起こりうること。
function changeRequestOf(
  item: WorkItem,
  derived: {
    readonly runs: readonly Run[];
    readonly latestRun: Run | undefined;
    readonly review: ReturnType<typeof reviewFactsOf>;
    readonly doneReason: WorkItemDetail["doneReason"];
  },
  deps: Pick<
    Deps,
    | "changeRequests"
    | "settings"
    | "findingHolds"
    | "reviewHold"
    | "automatedIdle"
    | "blocks"
    | "pullRequestWaits"
  >,
): WorkItemDetail["changeRequest"] {
  const queued = deps.changeRequests.findQueued(item.id);
  if (queued === undefined) return null;
  const { entries, requestedAt } = queued;
  const { runs, latestRun, review, doneReason } = derived;
  const heldByReview = isHeldByReview(queued, latestRun, deps.reviewHold);
  return {
    entries,
    requestedAt,
    willStart:
      queuedRequestWillStart({
        entries,
        automatedIdle: deps.automatedIdle(),
        accessBlocked: isAccessBlocked(deps.blocks.get(item.id)),
      }) &&
      isFindingFixReady(queued, deps) &&
      // レビューの指摘の扱いを待つ間は、急ぐ人が頼めるように、衝突の知らせと頼む操作を出させる。
      !heldByReview,
    wait: deps.pullRequestWaits.requestWaitOf(queued, latestRun),
    outlook: {
      neverStarts: isPullRequestMerged({
        status: item.status,
        doneReason,
        latestPrNumber: runs[0]?.prNumber ?? null,
      }),
      mayBecomeFindings: findingsMayReplace(entries, review, heldByReview),
      keepsFindingsWaiting:
        findingPlacementOf(entries) === "wait" &&
        review?.status === "reported" &&
        (review.findingCount ?? 0) > 0,
      reviewMayFollow: reviewMayRunAfterFix(entries, review),
    },
    askedWait: deps.pullRequestWaits.askedWaitOf(item.id, latestRun),
  };
}

// `newestRun` は、修正の実行も含めた最新の実行。
function runningFixOf(
  item: WorkItem,
  newestRun: Run | undefined,
  review: ReturnType<typeof reviewFactsOf>,
  changeRequests: Deps["changeRequests"],
): WorkItemDetail["runningFix"] {
  const entries = runningFixEntriesOf(item, newestRun, changeRequests);
  return entries === undefined
    ? null
    : { reviewMayFollow: reviewMayRunAfterFix(entries, review) };
}

// GitHub のコメントの受け取りの状態と、控えている受け取りを再開する時刻。
function commentIntakeFieldsOf(
  item: WorkItem,
  latestRun: Run | undefined,
  now: Date,
  deps: Pick<Deps, "changeRequests" | "holds" | "backoff" | "settings">,
): Pick<WorkItemDetail, "commentIntake" | "commentIntakeResumesAtMs"> {
  // 受け取りの対象は、確認待ちで、PR を作る流れ(初期設定と調査を除く)で、PR を作った実行を持つタスクである。
  const receives =
    item.status === "in_review" &&
    followsPullRequest(item.kind) &&
    latestRun?.prNumber != null;
  const commentIntake = receives
    ? commentIntakeOf(deps, item.id, latestRun.id, deps.holds.holdOf(item.id))
    : null;
  // 止めているタスクは、控えが解けても受け取らないので、再開の時刻を持たない。
  const untilMs = deps.backoff.untilMs();
  const waits = commentIntake === "active" && now.getTime() < untilMs;
  return { commentIntake, commentIntakeResumesAtMs: waits ? untilMs : null };
}

// 設計でサブタスクに分けた親の記録とサブタスクと、分けたサブタスクの親。
function splitFieldsOf(
  id: string,
  deps: Pick<Deps, "splits" | "repository">,
): Pick<
  WorkItemDetail,
  | "splitParent"
  | "split"
  | "parent"
  | "siblingBlocks"
  | "children"
  | "childrenProgress"
> {
  const childFields = childFieldsOf(id, deps);
  const split = deps.splits.findByParent(id);
  if (split === undefined) {
    return {
      splitParent: false,
      split: null,
      ...childFields,
      children: [],
      childrenProgress: null,
    };
  }
  const children = deps.splits.listChildLinks(id);
  return {
    splitParent: true,
    split: {
      runId: split.runId,
      approvedAt: split.createdAt,
      approvedDigest: split.approvedDigest,
    },
    ...childFields,
    children: withBlockers(children),
    childrenProgress: childrenProgressOf(children),
  };
}

// 印は取り込みの回の終わりにしか外れないので、確認待ちを離れたタスクの印は読まない。
// 印は PR を作った実行に付く。PR を閉じてやり直したタスクは、閉じた PR の印を読まない。
function isPullRequestConflicting(
  item: WorkItem,
  latestRun: Run | undefined,
  conflicts: Deps["conflicts"],
): boolean {
  return (
    item.status === "in_review" &&
    latestRun !== undefined &&
    conflicts.has(latestRun.id)
  );
}

// 元の PR から足したレビューのタスクが、待っているもの。
function reviewWaitFieldsOf(
  item: WorkItem,
  origin: ReturnType<Deps["pullRequests"]["findByWorkItem"]>,
  runs: readonly Run[],
  deps: Pick<Deps, "settings" | "findingFixes">,
): Pick<WorkItemDetail, "rereviewPending" | "relabelKept" | "findingFixWait"> {
  return {
    rereviewPending:
      item.status === "todo" ? (origin?.rereviewPending ?? null) : null,
    relabelKept:
      item.status === "reported" &&
      origin?.relabelKept === true &&
      postingOn(deps.settings.get()),
    findingFixWait:
      item.kind === "review"
        ? deps.findingFixes.waitOf({
            id: item.id,
            status: item.status,
            runId: runs[0]?.id ?? null,
          })
        : null,
  };
}

// 残った元の Issue について、MCP の入口が選んだこと。
function issueDecidedOverMcpOf(
  item: WorkItem,
  leftovers: Pick<IssueLeftoverStore, "decisionOf">,
): WorkItemDetail["issueDecidedOverMcp"] {
  if (item.status !== "done") return null;
  const decision = leftovers.decisionOf(item.id);
  return decision?.entry === "mcp" ? decision.action : null;
}

// 元の Issue の扱い。変更不要で完了にした、元が Issue のタスクだけが持つ。予定がなければ、人が閉じないと選んだ。
function issueCloseOf(
  item: WorkItem,
  doneReason: WorkItemDetail["doneReason"],
  issue: WorkItemDetail["issue"],
  closures: Deps["closures"],
): WorkItemDetail["issueClose"] {
  return (doneReason === "no_change_needed" ||
    doneReason === "no_change_needed_over_mcp") &&
    issue !== null
    ? issueCloseStateOf(closures.findByWorkItem(item.id))
    : null;
}

function issueLeftoverOf(
  id: string,
  deps: Pick<
    Deps,
    "leftovers" | "repository" | "runs" | "issues" | "products" | "splits"
  >,
): WorkItemDetail["issueLeftover"] {
  const target = deps.leftovers.findTarget(id);
  return target === undefined
    ? null
    : readIssueLeftover(target, { ...deps, workItems: deps.repository });
}

function confirmRunIdOf(
  item: WorkItem,
  latestRun: Run | undefined,
  record: PostMergeRecord | null,
  now: Date,
): WorkItemDetail["confirmRunId"] {
  const postMergeProblem =
    record === null
      ? null
      : postMergeProblemOf(
          { status: item.status, ci: record.ci, mergedAt: record.mergedAt },
          now,
        );
  return confirmableRunId({ item, latestRun, postMergeProblem }) ?? null;
}

function postMergeOf(
  item: WorkItem,
  record: PostMergeRecord | null,
  runs: readonly Run[],
  now: Date,
  products: Deps["products"],
): WorkItemDetail["postMerge"] {
  if (record === null) return null;
  const repository = runs.find((run) => run.id === record.runId)?.repository;
  return postMergeDetailStateOf(
    {
      status: item.status,
      ci: record.ci,
      mergedAt: record.mergedAt,
      watched: isRegistered(repository, products),
    },
    now,
  );
}

// 修正の実行が、CI の失敗を直していないときは、失敗が前の先頭のものかもしれないので、出さない。
function ciRepairsFor(
  { status }: WorkItem,
  latestRun: Run | undefined,
  ciRepairsOf: CiRepairsOf,
): ReturnType<CiRepairsOf> {
  const live = status === "running" || status === "paused";
  if (latestRun === undefined || (status !== "in_review" && !live)) return [];
  const repairs = ciRepairsOf(latestRun.id);
  return live && repairs[0]?.state !== "fixing" ? [] : repairs;
}

function openPointCountOf(
  item: WorkItem,
  latestRun: Run | undefined,
  runs: Pick<RunRepository, "prBodies">,
): number {
  if (item.status !== "in_review" || latestRun === undefined) return 0;
  return openPointCount(runs.prBodies(latestRun.id)[0] ?? "");
}

export type GetWorkItem = (id: string) => WorkItemDetail | undefined;

/**
 * タスクを1件返すユースケースを作る。
 *
 * @param deps 保存先と、メモリに持つ印の置き場と、設定と、時刻。
 * @returns ID のタスクに、詳細に出す値を足して返す関数。タスクがなければ `undefined` を返す。
 */
export function createGetWorkItem(deps: Deps): GetWorkItem {
  return (id) => {
    const item = deps.repository.findById(id);
    if (item === undefined) return undefined;
    // 新しい順に並ぶ。
    const runs = deps.runs.listByWorkItem(id);
    // 修正の実行を除いた、PR を作る側の最新の実行。
    const latestRun = latestImplementationRun(runs);
    const now = deps.clock.now();
    const postMerge = deps.postMerge.findRecord(id);
    const open = deps.inputRequests.findOpen(id);
    const origin = deps.pullRequests.findByWorkItem(id);
    const audited =
      item.source === "audit" ? deps.audits.findAudited(id) : undefined;
    const issue = issueOf(item, deps.issues.findByWorkItem(id), deps.issues);
    const review = reviewOf(item, runs, deps);
    const reviewFacts = reviewFactsOf(review, deps);
    const cancelReason = cancelReasonOf(item, deps, id);
    const doneReason = doneReasonOf(item, deps);
    const auditRequest = judgeAuditRequest(item, postMerge, deps);
    const canceledMidRun = isCanceledMidRun(
      item.status,
      latestRun?.result,
      open !== undefined,
      cancelReason === "pr_closed" || cancelReason === "pr_taken",
    );
    const continuationWait = continuationWaitOf(
      continuationFactsOf(item, open, runs[0]),
      deps.factoryStops,
    );
    return {
      ...item,
      ...resolveWorkItemStart(
        item,
        repositoriesOf(item, deps.products),
        continuationBlocksOf(deps.blocks, continuationWait),
        now,
      ),
      canceledMidRun,
      patternJudgementPending: patternJudgementPending({
        ...item,
        canceledMidRun,
      }),
      inputRequest: inputRequestOf(item, open, runs),
      changeRequest: changeRequestOf(
        item,
        { runs, latestRun, review: reviewFacts, doneReason },
        deps,
      ),
      runningFix: runningFixOf(item, runs[0], reviewFacts, deps.changeRequests),
      ...commentIntakeFieldsOf(item, latestRun, now, deps),
      ...splitFieldsOf(id, deps),
      pullRequestConflicting: isPullRequestConflicting(
        item,
        latestRun,
        deps.conflicts,
      ),
      ciRepairs: ciRepairsFor(item, latestRun, deps.ciRepairsOf),
      openPointCount: openPointCountOf(item, latestRun, deps.runs),
      // 一覧と同じ読みで決め、詳細の状態のラベルの強さが、一覧の区切りと食い違わないようにする。
      factoryWait: deps.pullRequestWaits.factoryWaitOf(item, () => runs),
      pullRequestWait: deps.pullRequestWaits.waitOf(item, runs),
      issue,
      pullRequest: pullRequestOf(item.source, origin, audited),
      cancelReason,
      ...reviewWaitFieldsOf(item, origin, runs, deps),
      continuationWait,
      doneReason,
      issueClose: issueCloseOf(item, doneReason, issue, deps.closures),
      issueDecidedOverMcp: issueDecidedOverMcpOf(item, deps.leftovers),
      issueLeftover: issueLeftoverOf(id, deps),
      review,
      audit: auditLinkOf(auditRequest, deps.repository),
      auditRequestable: auditRequest.kind === "requestable",
      rereviewRequestable:
        doneReason === "review_nits_fixed" && isRereviewRequestable(id, deps),
      originItem: originItemOf(item, origin, audited, deps),
      cause: causeOf(item, deps.repository),
      defects:
        flowOf(item.kind) === "implementation"
          ? deps.repository.listDefects(id)
          : [],
      confirmRunId: confirmRunIdOf(item, latestRun, postMerge, now),
      postMerge: postMergeOf(item, postMerge, runs, now, deps.products),
      overview: deps.itemOverviews.find(item),
      images: deps.images.list(id),
      imageFailures: deps.images.listFailures(id),
    };
  };
}
