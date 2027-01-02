import type { AddProposalItems } from "@/server/application/add-proposal-items";
import type { AgentGithubScope } from "@/server/application/agent-github-sessions";
import type { AgentTelemetryLaunch } from "@/server/application/agent-telemetry-sessions";
import type { CheckPushTarget } from "@/server/application/check-push-target";
import type { FindingFixHolds } from "@/server/application/finding-fix-holds";
import type { JoinableStatus } from "@/server/application/join-conflict-resolution";
import type { MakeDefectItems } from "@/server/application/make-defect-items";
import type { OpenConfinement } from "@/server/application/open-confinement";
import type { OpenSandbox } from "@/server/application/open-sandbox";
import type { AgentApiCallRepository } from "@/server/application/ports/agent-api-call-repository";
import type {
  AgentOutcome,
  AgentRunner,
  AgentTelemetryTarget,
  ReadAudit,
} from "@/server/application/ports/agent-runner";
import type { AgentVersionSource } from "@/server/application/ports/agent-version";
import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { CiExposureSource } from "@/server/application/ports/ci-exposure-source";
import type { ClaimJudgeFormat } from "@/server/application/ports/claim-judge-format";
import type { Clock } from "@/server/application/ports/clock";
import type { CommandRunner } from "@/server/application/ports/command-runner";
import type { DesignFormat } from "@/server/application/ports/design-format";
import type { DesignMockupFormat } from "@/server/application/ports/design-mockup-format";
import type { DesignMockupRepository } from "@/server/application/ports/design-mockup-repository";
import type { DesignOverviewFormat } from "@/server/application/ports/design-overview-format";
import type { DesignOverviewRepository } from "@/server/application/ports/design-overview-repository";
import type { DesignRefutationFormat } from "@/server/application/ports/design-refutation-format";
import type { DesignRefutationRepository } from "@/server/application/ports/design-refutation-repository";
import type { EntryRepliesFormat } from "@/server/application/ports/entry-replies";
import type { ExtensionStore } from "@/server/application/ports/extension-store";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { FindingAnswersFormat } from "@/server/application/ports/finding-answers";
import type { GateRedoRepository } from "@/server/application/ports/gate-redo-repository";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { GithubCiJobs } from "@/server/application/ports/github-ci-jobs";
import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import type { InvestigationReportFormat } from "@/server/application/ports/investigation-report";
import type { IssueIntakeStore } from "@/server/application/ports/issue-intake-store";
import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { MergedAuditStore } from "@/server/application/ports/merged-audit-store";
import type { MockupRevisionRepository } from "@/server/application/ports/mockup-revision-repository";
import type { MutationReportFile } from "@/server/application/ports/mutation-report";
import type { MutationTestRepository } from "@/server/application/ports/mutation-test-repository";
import type { PackageRanges } from "@/server/application/ports/package-ranges";
import type { PackageRegistry } from "@/server/application/ports/package-registry";
import type { PrClaimCheckRepository } from "@/server/application/ports/pr-claim-check-repository";
import type {
  PrTextFormat,
  SetupPrTextFormat,
} from "@/server/application/ports/pr-text";
import type { PrePrReviewRepository } from "@/server/application/ports/pre-pr-review-repository";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ReadProductStage } from "@/server/application/ports/product-stage";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type { PullRequestReviewStore } from "@/server/application/ports/pull-request-review-store";
import type {
  RecordingFiles,
  RecordingVideos,
} from "@/server/application/ports/recording-files";
import type {
  RepoConfig,
  RepoConfigRead,
} from "@/server/application/ports/repo-config";
import type { RequirementsFormat } from "@/server/application/ports/requirements-format";
import type { ReviewCoordinationFormat } from "@/server/application/ports/review-coordination-format";
import type { ReviewReaderRepository } from "@/server/application/ports/review-reader-repository";
import type {
  ReviewReportFormat,
  ReviewTriageFormat,
} from "@/server/application/ports/review-report";
import type { RunCleanupRepository } from "@/server/application/ports/run-cleanup-repository";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { RunImageFiles } from "@/server/application/ports/run-image-files";
import type { RunLaunchRepository } from "@/server/application/ports/run-launch-repository";
import type { RunOutputs } from "@/server/application/ports/run-outputs";
import type { RunRecordingRepository } from "@/server/application/ports/run-recording-repository";
import type {
  Run,
  RunChanges,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import type { RunScreenshotsRepository } from "@/server/application/ports/run-screenshots-repository";
import type { RunSessionRepository } from "@/server/application/ports/run-session-repository";
import type { ScreenshotFiles } from "@/server/application/ports/screenshot-files";
import type { UnseenScreensFormat } from "@/server/application/ports/unseen-screens";
import type { WorkItemImageRepository } from "@/server/application/ports/work-item-image-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import type { WorkLogReader } from "@/server/application/ports/work-log-reader";
import type { PullRequestConflicts } from "@/server/application/pull-request-conflicts";
import type { QueryBackoff } from "@/server/application/query-backoff";
import type { ReadOriginRequest } from "@/server/application/read-origin-request";
import type { FailedCheckLog, ReviewCi } from "@/server/application/review-ci";
import type { ReviewFacts } from "@/server/application/review-facts";
import type { RunControl, RunStop } from "@/server/application/run-control";
import type {
  MergedExtensions,
  StageExtensions,
} from "@/server/domain/extension";
import {
  GATE_DOCUMENTS,
  type GateDocument,
} from "@/server/domain/gate-document";
import type { GitIdentity } from "@/server/domain/git-identity";
import type { RunLaunchPurpose } from "@/server/domain/launch-purpose";
import type { LocalNames } from "@/server/domain/local-names";
import type { MergeConflict } from "@/server/domain/merge-conflict";
import type {
  ReadOnlyReason,
  ReviewMode,
} from "@/server/domain/pull-request-review";
import type { ReviewAspect } from "@/server/domain/review-aspect";
import {
  type FailureKind,
  limitKindOf,
  type RunPhase,
} from "@/server/domain/run";
import type { RunKind } from "@/server/domain/run-kind";
import type { RunPlace } from "@/server/domain/run-place";
import type { SecondarySessionRole } from "@/server/domain/run-session";
import {
  type GrantedCap,
  type LimitKind,
  type LimitOwner,
  type LimitStopReason,
  limitStopReason,
  type RunLeft,
} from "@/server/domain/stage-cap";
import type { StageLimits } from "@/server/domain/stage-limits";
import type { MethodFile } from "@/server/domain/stage-methods";
import type { WorkItem } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";
import type { LaunchLabel } from "@/server/domain/work-log";

/** タスクを進める流れが使う ports と、`main.ts` が渡す infrastructure の値。 */
export type RunWorkItemDeps = {
  readonly runs: Pick<
    RunRepository,
    | "findById"
    | "update"
    | "lastPushedSha"
    | "listConflictResolutions"
    | "listPullRequestCreations"
    | "listRevisionPushes"
    | "prBodies"
    | "prBodyHead"
    | "targetShas"
    | "listByWorkItem"
  >;
  /** 主のセッションのほかに持つセッションの、ID と費用と時間を、起動のたびに書き、再開で読む。 */
  readonly runSessions: Pick<
    RunSessionRepository,
    "list" | "save" | "saveWithRunTotals"
  >;
  /** エージェントを起動して `system/init` を受けるたびに、起動の記録(claude の版を含む)を足す。 */
  readonly runLaunches: Pick<
    RunLaunchRepository,
    | "add"
    | "recordUsedModels"
    | "recordCallTotals"
    | "listUntotaledOfRun"
    | "findLastOfSession"
  >;
  /** 起動が終わるたびに、その起動のモデルを呼んだ記録を読み、起動の記録に集計を書く。 */
  readonly apiCalls: Pick<AgentApiCallRepository, "addAll" | "listByLaunch">;
  /**
   * PR 前のレビューの記録を、実行の先頭のコミットごとに、1回だけ頼むために読み、書く。
   * 指摘を直した記録も、同じコミットごとに、1回だけ直すために読み、書く。
   */
  readonly prePrReviews: Pick<
    PrePrReviewRepository,
    | "listByRun"
    | "record"
    | "startFix"
    | "finishFix"
    | "dropStartedFix"
    | "listFixesByRun"
    | "saveLaterResolutions"
    | "listLaterResolutions"
  >;
  /** PR 前のレビューの、読み手の割り振りと結果を書き、一時停止の後に再開した実行と、PR の記録の行が読む。 */
  readonly reviewReaders: ReviewReaderRepository;
  /** PR の本文に書いたコマンドを、記録と照らした結果を、実行ごとに書き、再開した実行と修正の実行が読む。 */
  readonly claimChecks: Pick<
    PrClaimCheckRepository,
    "save" | "find" | "remove"
  >;
  /**
   * PR の本文の確認が、同じ作業のフォルダの実行すべての作業ログから、エージェントが動かしたコマンドを読む。
   * 主のセッションに条件を渡し直すかを決めるのに、会話が要約に置き換えられた回数も読む。
   */
  readonly workLog: Pick<WorkLogReader, "read" | "countSummaries">;
  /** PR の本文の確認が、起動したのに作業ログが空の実行を見つけるために、タスクの起動の記録を読む。 */
  readonly launchRecords: Pick<RunLaunchRepository, "listByWorkItem">;
  /**
   * 実行ごとの要件を、要件の段階が書き、再開と実装の頼みが読む。
   * 続きの実行と PR の記録は、流れのいちばん新しい要件(`findLatestOfFlow`)を読む。要件のやり直しの後は、やり直しの要件である。
   */
  readonly runRequirements: Pick<
    RunRequirementsRepository,
    "findByRun" | "findLatestOfFlow" | "record"
  >;
  /** 要件のやり直しで足された実行が、前の要件と、流れの人の注文のすべてを読む。実装の頼みも、注文のすべてを読む。PR の記録が、流れのやり直しの回数を数える。 */
  readonly requirementsRedos: Pick<
    GateRedoRepository,
    "findByRun" | "listInFlow" | "countInFlow"
  >;
  /**
   * 実行ごとの設計を、設計の段階が書き、再開と実装の頼みが読む。
   * 続きの実行と PR の記録は、流れのいちばん新しい設計(`findLatestOfFlow`)を読む。設計のやり直しの後は、やり直しの設計である。
   */
  readonly designRefutations: Pick<
    DesignRefutationRepository,
    "findByRun" | "start" | "recordObjections" | "finish"
  >;
  /** 画面を変える設計に添える、画面のモックアップ。設計を記録した後に1回だけ足し、実装とレビューと設計のやり直しに渡すときに読む。 */
  readonly designMockups: Pick<DesignMockupRepository, "record" | "findByRun">;
  /** 人が確かめるための、設計の要点。人の確認で止まる直前に、1回だけ足す。 */
  readonly designOverviews: DesignOverviewRepository;
  /** 人が頼んだ画面のモックアップの直し。頼まれたものを読み、終えた結果を書く。 */
  readonly mockupRevisions: Pick<
    MockupRevisionRepository,
    "listByRun" | "finish"
  >;
  /** タスクに付けた画像と、取り込めなかった枚数を、エージェントに渡すために読む。 */
  readonly images: Pick<
    WorkItemImageRepository,
    "list" | "listFailures" | "find"
  >;
  /** その画像を、実行のフォルダに書き、流れの終わりに消す。 */
  readonly imageFiles: RunImageFiles;
  /** 画面のモックアップを、エージェントが読むファイルに書く。前のファイルは、消してから作り直す。 */
  readonly replaceFile: (path: string, text: string) => Promise<void>;
  readonly runDesigns: Pick<
    RunDesignRepository,
    "findByRun" | "findLatestOfFlow" | "record"
  >;
  /** 設計のやり直しで足された実行が、前の設計と、流れの人の注文のすべてを読む。実装の頼みも、注文のすべてを読む。PR の記録が、流れのやり直しの回数を数える。 */
  readonly designRedos: Pick<
    GateRedoRepository,
    "findByRun" | "listInFlow" | "countInFlow"
  >;
  /** `parkForInput` は、行き詰まった実行を、作業を残して入力待ちにする。 */
  readonly workItems: Pick<
    WorkItemRepository,
    "findById" | "setStatus" | "finish" | "parkForInput"
  >;
  /** 続きの実行が、受けた止まりを読む。PR の記録が、人の入力の回数を数える。 */
  readonly inputRequests: Pick<
    InputRequestRepository,
    "findByContinuationRunId" | "continuedEntriesOn"
  >;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  /** 修正の実行が、人の中身と並んだ指摘を、直さず見送らせるかを決めるのに、ラベルの確かめの結果を読む。 */
  readonly findingHolds: Pick<FindingFixHolds, "labelOf">;
  /** 落ちた CI の修正の実行が、失敗したジョブを、始めるときに読み直す。 */
  readonly ciJobs: Pick<GithubCiJobs, "readHeadChecks">;
  /** その失敗したジョブのログを読む。 */
  readonly jobLogs: Pick<GithubReviewPullRequests, "readJobLog">;
  /** その読み出しが回数の上限に当たったときに、問い合わせを控える時刻。PR の取り込みと同じものを渡す。 */
  readonly githubBackoff: QueryBackoff;
  readonly git: GitWorkspace;
  readonly commands: CommandRunner;
  /** ミューテーションテストのコマンドが書いた報告を読む。 */
  readonly mutationReport: MutationReportFile;
  /** コマンドが、作業のフォルダの外に書くものの受け渡し。 */
  readonly runOutputs: RunOutputs;
  /** ミューテーションテストを流したか、流さなかった記録を、書いて読む。途中で止まった実行の片づけと、PR の本文の記録にも使う。 */
  readonly mutationTests: MutationTestRepository;
  /** 録画の台本があるかと、録画のコマンドが書いた録画を確かめる。 */
  readonly recordingFiles: RecordingFiles;
  /** 録画を、PR のコメントに貼るために開く。 */
  readonly recordingVideos: RecordingVideos;
  /** 録画を録れたか、録れなかった記録を、書いて読む。途中で止まった実行の片づけにも使う。 */
  readonly runRecordings: RunRecordingRepository;
  /** 撮影のコマンドが画像を書くフォルダを、作り直し、確かめ、消す。 */
  readonly screenshotFiles: ScreenshotFiles;
  /** 変えた画面を撮れたか、撮れなかった記録を、書いて読む。途中で止まった実行の片づけにも使う。 */
  readonly runScreenshots: RunScreenshotsRepository;
  readonly agent: AgentRunner;
  /** コードを動かすレビューが、読む起動の前に、claude の版を読む。版によって、渡す道具の決め方が違うため。 */
  readonly agentVersion: AgentVersionSource;
  readonly pullRequests: Pick<
    PullRequestHost,
    | "push"
    | "create"
    | "findOpen"
    | "rewriteBody"
    | "state"
    | "addLabel"
    | "commentWithFiles"
  >;
  /** 修正の実行が、始めた依頼の内容を読み、中身ごとの答えを書く。 */
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    "findByRunId" | "recordReplies" | "clearReplies"
  >;
  /** push の前に、push するコミットと、エージェントが書いた PR の文を走査する。 */
  readonly leaks: Pick<LeakScanner, "scan" | "scanText">;
  /** push の前に、エージェントが足した依存を、npm のレジストリで確かめる。結果は PR の記録に書く。PR のレビューの準備が、版を変えた依存の事実を読むのにも使う。 */
  readonly packageRegistry: PackageRegistry;
  /** PR のレビューの準備が、版を変えた依存の範囲を計算する。 */
  readonly packageRanges: PackageRanges;
  /** 追加した依存の確認が、リポジトリのレジストリの設定(`bunfig.toml`)を読む。読めなければ投げる。 */
  readonly parseToml: (text: string) => unknown;
  /** 同じ確かめが、`.yarnrc.yml` を読む。読めなければ投げる。 */
  readonly parseYaml: (text: string) => unknown;
  /** 追加した依存の確認全体の期限を、確かめのたびに新しく作る。期限が来ると合図が出る。 */
  readonly dependencyDeadline: () => AbortSignal;
  /** push の直前に、push の向かう先が、正しいリポジトリかを確かめる。 */
  readonly checkPushTarget: CheckPushTarget;
  /** Issue から足したタスクの PR の本文に、Issue を閉じる行を足すために、元の Issue を読む。 */
  readonly issues: Pick<IssueIntakeStore, "findByWorkItem">;
  /** 設計で分けたサブタスクの、親と兄弟を読む。レビューに着いたことも書く。 */
  readonly splits: Pick<
    WorkItemSplitRepository,
    "findParentOf" | "findByParent" | "listChildren" | "recordArrival"
  >;
  /** 同じ PR に使うリポジトリの、登録した GitHub の ID を読む。元の Issue と同じリポジトリかを、名前ではなく ID で見分けるため。実行を始めるときに、プロダクトの上限の上書きも読む。 */
  readonly products: Pick<
    ProductRepository,
    "findRepository" | "listIntakeProducts" | "findRunLimits"
  >;
  /** 初期設定の PR の本文に書く、CI の設定を、GitHub で読む。 */
  readonly ciExposure: CiExposureSource;
  readonly extensions: Pick<ExtensionStore, "write">;
  readonly status: Pick<FactoryStatus, "recordRateLimit">;
  readonly clock: Clock;
  /** 消せなかった worktree を、後で片付ける予定。 */
  readonly cleanups: Pick<RunCleanupRepository, "schedule" | "take">;
  /** 実行の流れを、一時停止と中止で止める。 */
  readonly control: Pick<RunControl, "begin">;
  /** 衝突の解消を push した後に、PR の衝突の印を外す。GitHub が計算を終えるのを待たずに、確認待ちのタスクの知らせを消すため。 */
  readonly pullRequestConflicts: Pick<PullRequestConflicts, "set">;
  /** 修正の実行の準備が、頼まれていない衝突の解消も載せてよいかを決める。 */
  readonly joinableStatus: JoinableStatus;
  /** 区切りの名前に付ける、推測できない値と、起動の鍵を作る。 */
  readonly ids: IdGenerator;
  /**
   * エージェントを起動するたびに、モデルを呼んだ記録の送り先を開き、起動が終わったら閉じる。
   * 開いた送り先は、その起動の記録だけを受ける。
   */
  readonly agentTelemetry: {
    readonly open: (launch: AgentTelemetryLaunch) => AgentTelemetryTarget;
    readonly close: (target: AgentTelemetryTarget) => void;
  };
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  /** GitHub に書く文に出さない、この Mac の場所の名前。PR の本文の主張の判定に渡す文と、判定が書いた理由に使う。 */
  readonly local: LocalNames;
  /** 拡張を読めなかった理由を、ログに残す。`message` は、どの実行のどの読み出しかを書いた英語の文。 */
  readonly logError: (message: string, error: unknown) => void;
  /** 失敗ではない出来事を、ログに残す。`message` は、どの実行の何かを書いた英語の文。 */
  readonly log: (message: string) => void;
  /** 監査の報告を頼むときに、いまある提案を読む。報告の指摘が選んだ提案の番号が、実在するかも確かめる。 */
  readonly auditProposals: Pick<AuditProposalStore, "known" | "numbers">;
  /** 監査が見つけた不具合から、直すタスクを作る。 */
  readonly makeDefectItems: MakeDefectItems;
  /** 繰り返し挙がった提案から、直すタスクを足す。監査の報告を書き終えるたびに呼ぶ。 */
  readonly addProposalItems: AddProposalItems;
  /** 監査が見つけた不具合を直すタスクを足したときに呼ぶ。パターンの判断と着手を急がせる。 */
  readonly onItemsAdded: () => void;
  /** プロダクトの拡張リポジトリを、決めたコミットの時点から読む。壊れていれば、誤りの場所を返す。 */
  readonly readProductStage: ReadProductStage;
  /** 監査のタスクが、どのマージのコミットを見直すかを読む。 */
  readonly mergedAudits: Pick<MergedAuditStore, "findAuditedMergeCommit">;
  /** リポジトリの拡張を、`configSha` のコミットの時点から読む。 */
  readonly readRepositoryStage: (
    git: GitWorkspace,
    fullName: string,
    sha: string,
  ) => Promise<StageExtensions>;
  /** 本体。初期設定でないタスクに渡す。 */
  readonly factoryStage: StageExtensions;
  /** 初期設定のタスクに渡す本体。`factoryStage` に、本体の初期設定の skill を足し、その名前を予約したもの。 */
  readonly factorySetupStage: StageExtensions;
  /**
   * 本体が、実行ごとに渡す MCP サーバー。
   *
   * 作業するリポジトリの GitHub を読むサーバーを返す。呼ぶたびに、その実行の前の接続の値は使えなくなる。
   * 返すサーバーの名前は、本体の段(`factoryStage` と `factorySetupStage`)が予約している。
   */
  readonly factoryMcpServers: (
    run: {
      readonly id: string;
      readonly repository: string;
      /** コードを動かすレビューの実行だけが持つ。読める範囲を、レビューする PR とユーザーの会話に狭める。 */
      readonly scope?: AgentGithubScope;
      /** 読むだけのレビューの実行だけが持つ。レビューする PR の番号。この PR だけは、書いた人によらず、外さずに読める。 */
      readonly reviewedPullRequest?: number;
      // 場所によって、エージェントから見た、このサーバーの URL が違う。
    },
    place: RunPlace,
  ) => Readonly<Record<string, unknown>>;
  /** 本体の PR のテンプレート。 */
  readonly factoryPrTemplate: string;
  /** 実行を閉じ込める VM を開く。VM を使わないサーバーでは undefined。 */
  readonly openSandbox: OpenSandbox | undefined;
  /** 実行のコマンドを閉じ込める囲いを開く。 */
  readonly openConfinement: OpenConfinement;
  /** `.afktory/config.json` の文面を読む。ないか、壊れているかも答える。 */
  readonly parseRepoConfig: (text: string | undefined) => RepoConfigRead;
  readonly prText: PrTextFormat;
  /** PR の本文の主張を、記録と照らして、エージェントに挙げさせる形。 */
  readonly claimJudge: ClaimJudgeFormat;
  /** 修正の実行が、依頼の中身ごとの答えを、エージェントに書かせる形。 */
  readonly entryReplies: EntryRepliesFormat;
  /** PR 前のレビューの指摘ごとの答えを、エージェントに書かせる形。 */
  readonly findingAnswers: FindingAnswersFormat;
  /** 作業の後に残った、見ていない画面を、エージェントに挙げさせる形。 */
  readonly unseenScreens: UnseenScreensFormat;
  /** 初期設定のタスクの PR の文を、エージェントに書かせる形。 */
  readonly setupPrText: SetupPrTextFormat;
  /** 要件の段階の要件を、エージェントに書かせる形。 */
  readonly requirementsFormat: RequirementsFormat;
  /** 設計の段階の設計を、エージェントに書かせる形。 */
  readonly designFormat: DesignFormat;
  /** 設計への反論と、その答えを、エージェントに書かせる形。 */
  readonly designRefutationFormat: DesignRefutationFormat;
  readonly designMockupFormat: DesignMockupFormat;
  readonly designOverviewFormat: DesignOverviewFormat;
  /** 調査のタスクの報告を、エージェントに書かせる形。 */
  readonly investigationReport: InvestigationReportFormat;
  /** レビューのタスクの報告を、エージェントに書かせる形。 */
  readonly reviewReport: ReviewReportFormat;
  /** PR 前のレビューのまとめ役の答えを、エージェントに書かせる形。 */
  readonly reviewCoordination: ReviewCoordinationFormat;
  /** レビューのタスクで、コードを動かしてよいかを、エージェントに答えさせる形。 */
  readonly reviewTriage: ReviewTriageFormat;
  /** レビューのタスクの、元の PR を読む。 */
  readonly pullRequestIntake: Pick<
    PullRequestIntakeStore,
    "findByWorkItem" | "adoptKeptRelabel"
  >;
  /** レビューの準備と、CI の結果を入れる頼みを作り直す再開で、PR の先頭のコミットのチェックと、失敗したジョブのログを読む。準備では、PR の今の姿も読む。 */
  readonly reviewPullRequests: Pick<
    GithubReviewPullRequests,
    "readPullRequest" | "readHeadChecks" | "readJobLog"
  >;
  /** レビューの準備と再開が、PR を作ったタスクの、元の依頼を読む。 */
  readonly readOriginRequest: ReadOriginRequest;
  /** レビューの実行ごとの記録を、準備で書き、再開で読み、コードを動かしたかを書く。 */
  readonly reviews: PullRequestReviewStore;
  /** 指定のミリ秒だけ待つ。レビューの準備で PR の先頭が落ち着くのを、衝突の解消の準備で GitHub の衝突の計算を待つ。テストは、待たずに返す関数を渡す。 */
  readonly wait: (milliseconds: number) => Promise<void>;
};

/** 実行を、その種類の失敗で終わらせる例外。流れの途中から、後始末の1か所へ戻るために使う。 */
export class RunFailure extends Error {
  readonly kind: FailureKind;
  /** 残りの金額が足りず、直しを始めずに終わった失敗か。入力待ちの止まりの事実に残す(`InputRequestFacts.fixNotStarted`)。 */
  readonly fixNotStarted: boolean;
  /** 金額か時間の上限の失敗で、届いた上限の持ち主。ほかの失敗では意味を持たない。 */
  readonly limitOwner: LimitOwner;

  constructor(
    kind: FailureKind,
    detail: string,
    options: {
      readonly fixNotStarted?: boolean;
      /** 上限の失敗で、届いた上限の持ち主。省くと、1回の実行の上限である。 */
      readonly limitOwner?: LimitOwner;
      /** 元の例外。失敗を受け止めて先へ進む所が、故障と、設計どおりの見送りを見分けるために渡す。 */
      readonly cause?: unknown;
    } = {},
  ) {
    super(
      detail,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.kind = kind;
    this.fixNotStarted = options.fixNotStarted === true;
    this.limitOwner = options.limitOwner ?? "run";
  }
}

/**
 * 主のセッションに、上限を掛ける段。
 *
 * - `fix_findings`: PR 前のレビューの指摘を直す段
 * - `look_at_screens`: 作業の後に、見ていない画面を見させる段
 * - `look_in_fix`: 直す段の中で、見ていない画面を見させる段。使った分は、直す段に数えない
 */
export type MainStage = "fix_findings" | "look_at_screens" | "look_in_fix";

/** 上限を掛けたセッションの名前。主のセッションのほかに持つセッションの役割と、主のセッションに上限を掛けた段である。 */
export type CappedSession = SecondarySessionRole | MainStage;

/**
 * 主のセッションのほかに持つセッションが、そのセッションだけの上限(`SessionCap`)を使い切ったことを知らせる例外。
 *
 * 実行の上限を使い切ったときの `RunFailure` とは、別の例外である。呼ぶ側が、この例外だけを受けて、実行を進められるようにするため。
 * 実行の上限が先に尽きたときは、この例外ではなく `RunFailure` になる。
 * 渡した上限が、実行の残りで狭めたものだったときも、この例外である。`owner` が、どちらの上限かを言う。
 * 受けなければ、`settle` が、同じ種類の上限の失敗(`budget_exceeded`、`time_exceeded`)にする。
 */
export class SessionCapReached extends Error {
  /** 上限を使い切ったセッションの役割。主のセッションに掛けた、段だけの上限は、段の名前(`MainStage`)である。 */
  readonly role: CappedSession;
  /** 使い切った上限。金額(`budget`)か、時間(`time`)か。 */
  readonly limit: LimitKind;
  /** 使い切った上限の持ち主。工程の上限(`stage`)か、実行の残りで狭めた額(`run`)か。 */
  readonly owner: LimitOwner;

  constructor(
    role: CappedSession,
    limit: LimitKind,
    detail: string,
    owner: LimitOwner = "stage",
  ) {
    super(detail);
    this.name = "SessionCapReached";
    this.role = role;
    this.limit = limit;
    this.owner = owner;
  }
}

/**
 * 上限で止まった起動の例外を、失敗にしない工程が記録する理由にする。
 *
 * @param error 起動が投げた例外。
 * @returns 工程の上限か、1回の実行の上限の理由。上限で止まったのでなければ undefined。
 */
export function limitStopOf(error: unknown): LimitStopReason | undefined {
  if (error instanceof SessionCapReached) {
    return limitStopReason(error.limit, error.owner);
  }
  if (!(error instanceof RunFailure)) return undefined;
  const limit = limitKindOf(error.kind);
  return limit === undefined
    ? undefined
    : limitStopReason(limit, error.limitOwner);
}

/**
 * レビューする PR が、閉じられたか、マージされていたことを知らせる例外。
 * 実行を失敗にせず、タスクを中止か完了にするために使う。閉じた PR は、レビューする意味がなく、利用者にも失敗として見せないため。
 */
export class PullRequestClosed extends Error {
  /** マージされたか、マージされずに閉じられたか。 */
  readonly state: "closed" | "merged";

  constructor(detail: string, state: "closed" | "merged") {
    super(detail);
    this.name = "PullRequestClosed";
    this.state = state;
  }
}

/**
 * レビューする PR を、新しいレビューのタスクがレビューしていることを知らせる例外。
 * ラベルの付け直しで、完了したタスクの代わりに新しいタスクができた後に、前のタスクを、削除から戻して着手したときに使う。
 * 実行を失敗にせず、タスクを中止にするために使う。失敗にしても、やり直しが同じ結果を繰り返すだけで、利用者にできることがないため。
 */
export class PullRequestTaken extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "PullRequestTaken";
  }
}

/** エージェントが利用の上限に達したことを知らせる例外。実行を失敗にせず、一時停止にするために使う。 */
export class UsageLimitReached extends Error {
  /** 知らされた解除の時刻。知らされていなければ null。 */
  readonly resetsAt: Date | null;

  constructor(resetsAt: Date | null) {
    super("the usage limit was reached");
    this.resetsAt = resetsAt;
  }
}

/** push する差分が CI のファイルに触れ、止める側の設定のとき、実行を一時停止にすることを知らせる例外。失敗にせず、`settle` が一時停止を書く。 */
export class RunPaused extends Error {
  /** 止めたコミット。 */
  readonly heldSha: string;

  constructor(heldSha: string) {
    super("the run was paused before the push: ci_files_changed");
    this.heldSha = heldSha;
  }
}

/** 門(`gateAfter`)で、人の確認を待つために、実行を一時停止にすることを知らせる例外。失敗にせず、`settle` が一時停止を書く。 */
export class GateReached extends Error {
  /** 人が確かめる文書。止めたときの一時停止の理由は、この文書が決める(`GATE_DOCUMENTS`)。 */
  readonly document: GateDocument;

  constructor(document: GateDocument) {
    super(
      `the run was paused at the gate: ${GATE_DOCUMENTS[document].reviewReason}`,
    );
    this.document = document;
  }
}

/** 完了したエージェントの起動の結果。 */
type CompletedOutcome = Extract<AgentOutcome, { kind: "completed" }>;

/**
 * 1つのセッションの中で、同じセッションを続けてエージェントを起動する。
 *
 * どの起動も、目的(`LaunchPurpose`)を渡す。モデルと effort は、目的ごとの設定から選ぶ。
 * 目的は呼ぶ側が決める。省けないので、新しい起動を足すときは、目的を決めることになる。
 */
export type AgentSession = {
  /**
   * 許した道具で作業させる。2回目からは、前のセッションを続ける。
   *
   * 完了しなければ、その種類の `RunFailure` を投げる。
   *
   * `label` は、この起動の名前で、作業ログの区切りの見出しになる。
   * 省くと、起動する時点の実行の段階が名前になる。段階の名前では、何のための起動かが伝わらないときだけ渡す。
   */
  work(
    prompt: string,
    purpose: RunLaunchPurpose,
    label?: LaunchLabel,
  ): Promise<CompletedOutcome>;
  /**
   * 読む道具だけで作業させる。前のセッションを続ける。
   *
   * 使える道具は、ファイルを読む、探すだけである(`READ_ONLY_TOOLS`)。MCP サーバーは、GitHub を読むサーバーだけを渡し、フックは動かさない。
   * コードを動かすレビューでは、条件が揃えば、動かす起動と同じ道具を渡し、読む道具だけをフックで通す(`GUARDED_READ_TOOLS`)。
   * 主のセッションのほかに持つセッションの `read` は、MCP サーバーも渡さない。ファイルを読む道具だけになる。
   * ファイルもブランチも変えられず、コマンドも動かせない。
   * 完了しなければ、その種類の `RunFailure` を投げる。
   *
   * @param prompt 頼む文。
   * @param purpose 起動の目的。
   * @param readableFiles 作業のフォルダの外にあっても、読んだ場所の確かめが、中とみなすファイル(`AgentRequest.readableFiles`)。省くと、作業のフォルダの中だけが中である。
   * @param label 起動の名前。`work` と同じ。
   */
  read(
    prompt: string,
    purpose: RunLaunchPurpose,
    readableFiles?: readonly string[],
    label?: LaunchLabel,
  ): Promise<CompletedOutcome>;
  /**
   * 道具を1つも渡さずに、前のセッションを続けて、形の決まった答えを書かせる。
   *
   * ファイルもブランチも変えられないようにするため、道具を渡さない。
   * 完了しなければ、その種類の `RunFailure` を投げる。
   *
   * `label` は、この起動の名前で、作業ログの区切りの見出しになる。
   * 省くと、起動する時点の実行の段階が名前になる。
   * 段階の名前では、何のための起動かが伝わらないときだけ渡す(依頼の中身への答え)。
   */
  answer(
    prompt: string,
    jsonSchema: string,
    purpose: RunLaunchPurpose,
    label?: LaunchLabel,
  ): Promise<CompletedOutcome>;
  /**
   * 直前の起動と同じ道具、MCP、拡張のまま、道具の呼び出しをフックですべて断り、文で答えを書かせる。
   *
   * `answer` は、道具を空にして `--json-schema` を渡すので、会話の前置きの先頭(道具の一覧)が変わり、続けるセッションのキャッシュを書き直す。
   * この起動は、道具の一覧を変えず、形を渡さない(`jsonSchema` なし)ので、キャッシュを読める。答えの形は、頼む文に書き、結果の文(`resultText`)を呼ぶ側が読む。
   * 直前が作業の起動(`work`)なら作業の道具を、読むだけの起動(`read`)なら読む道具だけを渡す。直前の起動が分からなければ、読む道具だけにする。
   * 拡張のフックは、この起動でも動く。そのため、プロダクトの拡張がフックを持つときは使わない(`keepsCache`)。道具の呼び出しの断りは、ほかのフックが `allow` を返しても勝つ。
   * キャッシュはモデルごとなので、`purpose` のモデルが、セッションが前に動いたモデルと違うと、キャッシュは読めない。呼ぶ前に `keepsCache` で確かめる。
   * 完了しなければ、その種類の `RunFailure` を投げる。
   *
   * @param prompt 頼む文。答えの形を書く。
   * @param purpose 起動の目的。
   * @param label 起動の名前。`answer` と同じ。
   */
  answerKeepingCache(
    prompt: string,
    purpose: RunLaunchPurpose,
    label?: LaunchLabel,
  ): Promise<CompletedOutcome>;
  /**
   * `purpose` の起動が、続けるセッションのキャッシュを読めるか。`answerKeepingCache` を使ってよいかの判断に使う。
   *
   * 直前の起動が道具を渡した起動で、そのモデルと、`purpose` の起動のモデルが同じで、プロダクトの拡張がフックを持たないときだけ真。
   * フックは、この起動でも動き、作業のフォルダのファイルを書き換えうる。検証の後に変更が残ると、実行が失敗するため、フックがあれば偽にする。
   * 直前の起動の道具とモデルは、起動の記録(`RunLaunchRepository.findLastOfSession`)から読む。一時停止から再開した実行でも、同じ答えになる。
   * 記録がないとき、レビューでない実行の主のセッションは、`build` の作業の起動の続きとみなす。ほかのセッションは偽にする。
   * どちらもモデルを渡さない設定なら、同じとみなす(続けた起動は、前のモデルのまま動く)。
   *
   * @param purpose これから起動する目的。
   */
  keepsCache(purpose: RunLaunchPurpose): boolean;
};

/**
 * セッション1つ分の、金額と時間の上限の残りと、続けるセッションの ID。
 *
 * 数えた値は、実行の合計(`runs.cost_usd` と `runs.active_ms`)に入る。
 */
export type SessionUsage = {
  /**
   * 金額の上限の残り(米ドル)。実行の残りがなければ `budget_exceeded` の `RunFailure` を投げる。
   *
   * 実行の合計(全セッションの合計)から数える。実行の残りを先に確かめる。
   * セッションに上限(`SessionCap`)があれば、その残りと小さいほうを返す。
   * 役割の費用の合計(終えたセッションの分を含む)が上限に達していれば、`SessionCapReached` を投げる。
   */
  budgetLeft(): number;
  /**
   * 時間の上限の残り(ミリ秒)。実行の残りがなければ `time_exceeded` の `RunFailure` を投げる。
   *
   * 実行の合計から数える。実行の残りを先に確かめる。
   * セッションに上限があれば、その残りと小さいほうを返す。上限に達していれば、`SessionCapReached` を投げる。
   */
  timeLeft(): number;
  /** 続けるセッションの ID。まだなければ null。 */
  sessionId(): string | null;
  /** セッションの ID を、受けた時点で書く。起動が終わるのを待たないため。 */
  recordSession(sessionId: string): void;
  /**
   * 起動が、金額か時間の上限で止まったときに、その上限が、このセッションだけの上限だったかを答える。
   *
   * 直前に渡した残り(`budgetLeft`、`timeLeft`)が、セッションの上限で決まっていたときだけ、例外を返す。
   * 実行の上限で決まっていたときと、主のセッションは、undefined を返す。
   *
   * @param limit 止まった上限。
   * @returns 投げるべき `SessionCapReached`。セッションの上限でなければ undefined。
   */
  capReached(limit: "budget" | "time"): SessionCapReached | undefined;
  /** エージェントの起動1回の分を数える。金額は、そのセッションの合計なので、足さずに、いまのセッションの分を置き換える。 */
  addAgent(outcome: {
    readonly totalCostUsd: number | null;
    readonly durationMs: number;
  }): void;
};

/**
 * 主のセッションのほかに持つセッションの、金額と時間の上限。
 *
 * 実行の上限の内側で、その役割だけに掛ける。省いた欄は、実行の上限だけが効く。
 * 数えるのは、役割の合計である。新しいセッションで始め直した後も、終えたセッションの分を含む。
 * 値は、有限の数でなければならない。そうでなければ、開くときに例外を投げる。
 */
type SessionCap = Pick<GrantedCap, "runBound"> & {
  /** その役割の費用の合計の上限(米ドル)。 */
  readonly budgetUsd?: number;
  /** その役割の起動に使える時間の合計の上限(ミリ秒)。 */
  readonly timeMs?: number;
};

/** 主のセッションのほかに持つセッションを開くときの指定。 */
export type SecondarySessionOptions = {
  /** その役割だけの上限。省くと、実行の上限だけが効く。 */
  readonly cap?: SessionCap;
  /**
   * `read` の起動のたびに、起動が終わった後(途中で終わったときも)、読んだ場所の確かめを受け取る。
   *
   * 主のセッションの確かめ(レビューの実行の記録)とは別である。役割を持つセッションの確かめは、呼ぶ側が受けて使う。
   * 確かめが得られなかった起動(起動できなかったときなど)は、undefined を受ける。
   */
  readonly onReadAudit?: ((audit: ReadAudit | undefined) => void) | undefined;
  /**
   * 前のセッションを続けず、新しい空のセッションで始め直すか。省くと、続ける。
   *
   * 前のセッションの ID は捨てる。費用は、役割の合計に残す。時間も、足し続ける。
   * 対象の差分が変わったときなど、前のセッションの文脈を持ち越したくないときに使う。
   */
  readonly fresh?: boolean;
};

/**
 * 1つの実行の金額と動いた時間を数え、実行に書く。
 *
 * 動いた時間には、エージェントの時間と、設定のファイルに書いたコマンドの時間を数える。
 * 自身は、実行の主のセッションの分を数える。主のセッションのほかのセッションは `openSession` で開く。
 */
export type RunUsage = SessionUsage & {
  /**
   * 主のセッションのほかに持つセッションの、金額と時間を数えるものを開く。
   *
   * 実行の費用と動いた時間は、主のセッションと、このセッションの分の合計になる。
   * 続けるセッションの ID は、このセッションが持ち、主のセッションの ID(`sessionId`)を変えない。
   * 同じ実行の同じ役割は、1つの行である。再開した実行は、前のセッションの ID と、費用と時間の合計を引き継ぐ。
   * 新しいセッションで始め直しても(`fresh`)、費用と時間は、役割の合計として残る。
   *
   * @param role セッションの役割。
   * @param options 上限と、始め直すか。
   * @returns そのセッションの金額と時間を数えるもの。
   * @throws 上限の値が有限の数でないとき。
   */
  openSession(
    role: SecondarySessionRole,
    options?: SecondarySessionOptions,
  ): SessionUsage;
  /**
   * 主のセッションに、段だけの上限(`StageCap`)を重ねた、数えるものを返す。
   *
   * 上限は、開いた時点からの、実行の合計(金額と時間)の増え分に掛ける。主のセッションの起動の金額と時間に、検証のコマンドが使った時間も、数える。
   * 検証のコマンドは、段の上限では止めない。コマンドの制限時間は、実行の残りである。段の上限は、次の起動を渡すときに確かめる。
   * セッションの ID と、費用の置き換えは、主のセッションと同じに扱う。
   * 実行の上限を先に確かめる(実行の上限の `RunFailure` は、そのまま投げる)。段の上限を使い切ると、`SessionCapReached`(役割は段の名前)を投げる。
   * 直す段(`fix_findings`)では、起動が終わるたびに、使った分を、実行の直しの合計(`Run.fixStageSpent`)にも足す。再開した実行が、直しの上限の1回分を新しく使わないためである。
   *
   * @param cap 上限。値は有限の数であること。
   * @param stage 上限を掛ける段。省くと、直す段。
   * @returns 上限を重ねた、主のセッションの数えるもの。
   * @throws 上限の値が有限の数でないとき。
   */
  capMain(cap: StageCap, stage?: MainStage): SessionUsage;
  /**
   * worktree の中でコマンドを1つ流し、かかった時間を数える。
   *
   * コマンドには、時間の上限の残りだけを渡す。流した後に残りがなければ、`time_exceeded` の `RunFailure` を投げる。
   *
   * @param command シェルに渡すコマンドの文字列。
   * @param options `timeoutMs` は、このコマンドの制限時間。実行の残りのほうが短ければ、残りを使う。`env` は、足す環境変数。`forFix` が真なら、かかった時間を、実行の直しの合計にも足す。
   * @returns 成功したかと、出力の末尾。制限時間で止めたときは、`timedOut` が真になる。
   */
  runCommand(
    command: string,
    options?: {
      readonly timeoutMs?: number;
      readonly env?: Readonly<Record<string, string>>;
      readonly forFix?: boolean;
    },
  ): Promise<{ ok: boolean; output: string; timedOut?: boolean }>;
};

/** 主のセッションの、ある段だけに掛ける、金額と時間の上限。 */
export type StageCap = GrantedCap;

/** 実行が読む、プロダクトの拡張リポジトリと、準備のときに決めたコミット。 */
export type PinnedExtension = {
  /** 拡張リポジトリの正式な表記(`owner/name`)。着手のときに、タスクのプロダクトに結んであったもの。 */
  readonly repository: string;
  /** 準備のときに読んだ、既定のブランチの先頭。この実行は、このコミットだけを読む。 */
  readonly sha: string;
};

/**
 * 衝突の解消の実行が、ファクトリーの自動のマージを足場にしているときの、そのマージの材料。
 *
 * 実行の行(`Run`)は、流れを始めた時の行なので、準備で書いた値は古い。
 * そのため、準備で決めた値を、ここで持ち回る。再開のときは、実行の行から読み直す。
 */
export type ConflictResolutionContext = {
  /** マージする前の、PR のブランチの先頭(`conflict_head_sha`)。きれいなマージのコミットの第1の親になる。 */
  readonly headSha: string;
  /** マージした、既定のブランチの先頭(`target_sha`)。きれいなマージのコミットの第2の親になる。 */
  readonly targetSha: string;
  /** 自動のマージが、衝突と判定したもの。空なら、衝突なしに取り込めた実行である(`mergedCleanly`)。 */
  readonly conflicts: readonly MergeConflict[];
  /**
   * きれいなマージのコミットの作者にする、利用者の git の名前とメールアドレス。
   * 設定のファイルはエージェントも書けるので、エージェントを起こす前の準備で読んだ値を持ち回る。再開のときは、読み直す。
   */
  readonly identity: GitIdentity;
};

/**
 * 衝突なしに取り込めた既定のブランチを、push するための実行かを答える。
 *
 * 手元では衝突がなく、GitHub が衝突していると判断し続けた PR の実行か、落ちた CI の修正のために取り込んだ実行である。エージェントに解消させるものがない。
 *
 * @param context 準備を終えた実行の、マージの材料。
 */
export function mergedCleanly(
  context: Pick<RunContext, "resolution">,
): boolean {
  return context.resolution?.conflicts.length === 0;
}

/**
 * push する変更のうち、この PR が変えたものを数える起点のコミットを返す。
 *
 * 既定のブランチを取り込んだ実行は、取り込んだ先頭にする。そこからの差分には、PR の変更と、解消で書き換えたファイルだけが入り、取り込んだだけの変更は入らない。
 * `configSha` も、ふつうは同じコミットである。既定のブランチが着手のコミットより前に巻き戻されたときだけ、`configSha` は着手のコミットのままになり、そこからの差分には、取り込んだだけの変更が混ざる。
 *
 * @param context 準備を終えた実行。
 * @returns 起点のコミット。取り込んでいない実行では `configSha`。
 */
export function changesBaseOf(
  context: Pick<RunContext, "resolution" | "configSha">,
): string {
  return context.resolution?.targetSha ?? context.configSha;
}

/** レビューの実行の、準備で決まった値。レビューのタスクの実行だけが持つ。 */
export type ReviewContext = {
  /** この実行の方式。PR が許す方式と、モデルから決める。 */
  readonly mode: ReviewMode;
  /** PR が許す方式。前のレビューの結果を渡すかと、ほかの人が書いた会話を読ませるかは、これで決める。 */
  readonly allowedMode: ReviewMode;
  /** 読むだけにした理由。読むだけでなければ null。PR のための理由は、記録に持たないので、再開した実行では null で、報告には書かない。 */
  readonly readOnlyReason: ReadOnlyReason | null;
  /** レビューする PR の先頭のコミット。作業のフォルダに取り出してある。 */
  readonly headSha: string;
  /** レビューする PR の番号。 */
  readonly pullRequestNumber: number;
  /** レビューする PR の ID(GraphQL のノードの ID)。 */
  readonly pullRequestId: string;
  /** ログインしているユーザーの GitHub のログイン名。準備のときに読んだ。再開のときは、記録から読む。 */
  readonly viewerLogin: string;
  /** コードを動かして確かめ始めたか。再開した実行は、記録から読む。 */
  readonly executed: boolean;
  /** コードを動かすつもりだったが、動かさなかった理由。再開した実行は、記録から読む。 */
  readonly stopReason: string | null;
  /**
   * 修正の後の再レビューで、前のレビューの先頭から今の先頭までに変わったファイルのうち、今の PR の変更の範囲か、前のレビューの変更の範囲にあるもののパス。どちらかの範囲がなければ、絞らない(`readChangedFiles`)。
   *
   * 準備のときに読む。読めなかったとき(前のコミットが複製にないなど)と、修正の後の再レビューでないときは null。
   * 再開した実行は、記録に持たないので null で、最初の頼みを作り直すときも、一覧なしで頼む。
   */
  readonly changedFiles: readonly string[] | null;
  /**
   * 変更に当てはまる観点(`aspectsOf`)。頼みの読み方と、指摘に付けさせる観点と、報告の記録に使う。
   *
   * 準備のときに、変更の範囲から決める。再開した実行は、記録の範囲から決める。
   * 範囲を決められなかったときは、いつも見る観点と、元の依頼の設計から決めた観点だけにする。
   */
  readonly aspects: readonly ReviewAspect[];
  /**
   * レビューする先頭のコミットの CI の結果。頼みに写す。
   *
   * 準備のときに、PR の先頭のコミットのチェックを読んで決める。記録には持たない。
   * 再開した実行は、この値を入れる頼みを作り直すときだけ、読み直す(`reopenReview`)。ほかの再開では、渡せない(`unavailable`)。
   */
  readonly ci: ReviewCi;
  /** 準備でファクトリーが集めた事実。頼みに写す。 */
  readonly facts: ReviewFacts;
};

/** 通らなかった準備のコマンドと、その出力の末尾。 */
export type FailedPreparation = {
  readonly command: string;
  readonly output: string;
};

/** 1つの実行の、準備で決まった値。手順ごとの関数が受け取る。 */
export type RunContext = {
  readonly deps: RunWorkItemDeps;
  readonly run: Run;
  /** 実行の種類。流れを始めるときに1回だけ読む(`readRunKind`)。種類で分かれる処理は、行の参照ではなく、これを読む。 */
  readonly runKind: RunKind;
  readonly item: WorkItem;
  /**
   * 実行が、設定、リポジトリの拡張、除外、CI のリンクを読むコミット。
   *
   * PR ぜんたいの変更を数える起点は、このコミットではなく、`changesBaseOf` で決める。
   * PR を作る実行は着手のコミット、修正の実行は PR の基点(`pullRequestBase`)である。
   * 修正の実行では、人が既定のブランチを取り込んだ後に、着手のコミットより新しくなる。
   * 設定と拡張の読み出し、除外の読み出し、CI のリンクの読み出し、レジストリの設定の読み出しに使う。
   * PR を作る実行だけが通る段(PR の文、PR 前のレビュー、初期設定で変えてよいファイルの確かめ)は、変更の起点にも使う。既定のブランチを取り込まないためである。
   */
  readonly configSha: string;
  /**
   * この実行が足したコミットの範囲の起点。範囲は、このコミットの後から HEAD まで。
   *
   * PR を作る実行は着手のコミット、修正の実行は始めたときの PR の先頭(`rangeBaseOf`)。
   * 検証するコミット、走査する範囲、CI のファイルの検出、残す patch に使う。
   */
  readonly base: string;
  /** PR の向き先。準備のときに知ったもの。`default_branch` を足す前に準備した実行は null で、PR を作る直前に読む。 */
  readonly defaultBranch: string | null;
  readonly worktree: string;
  /** `configSha` のコミットから読んだ設定。初期設定のタスクは、まだないので null。 */
  readonly config: RepoConfig | null;
  /** プロダクトの拡張リポジトリと、そのコミット。結んでいないプロダクトと、プロダクトのないタスクは null。 */
  readonly extension: PinnedExtension | null;
  /**
   * 衝突の解消のために、ファクトリーが自動でマージしたコミットを足場にする実行の、マージの材料。
   * このとき、範囲の起点(`base`)は、そのマージのコミットである。ほかの実行は null。
   */
  readonly resolution: ConflictResolutionContext | null;
  /** レビューの実行の、準備で決まった値。レビューのタスクの実行だけが持つ。ほかは null。 */
  readonly review: ReviewContext | null;
  /**
   * 既定のブランチを取り込む前に読んだ、落ちた CI の、失敗したチェックごとのログ。
   *
   * 組み合わせが原因の CI の修正は、ログを読めないときに取り込まないよう、準備で先に読む。ほかの実行と、再開した実行は持たず、最初の頼みの直前に読む。
   */
  readonly ciLogs?: readonly FailedCheckLog[] | undefined;
  /** 続きの準備か、衝突の印が残った木の準備で、通らなかったコマンド。流れの最初の頼みに添えて、エージェントに直させる(`withFailedPreparation`)。 */
  readonly failedPreparation?: readonly FailedPreparation[] | undefined;
  /** 渡した拡張の記録。 */
  readonly record: MergedExtensions["record"];
  /** この実行のために書いた拡張のフォルダ(`ext/`)の絶対パス。手法のファイルの場所を、頼みの文に書くために使う。 */
  readonly extensionDir: string;
  /** この実行に渡した手法のファイル。差し替えたものは、差し替えた後の中身である。 */
  readonly methods: readonly MethodFile[];
  readonly usage: RunUsage;
  /** 工程ごとの、金額と時間の上限。始めたか再開したときの設定の写しで、途中で設定を変えても変わらない。 */
  readonly stageLimits: StageLimits;
  /** 主のセッション。実行の最初の起動から、続きの起動まで、同じセッションを続ける。 */
  readonly session: AgentSession;
  /**
   * 主のセッションのほかに、役割を持つセッションを開く。
   *
   * 主のセッションの文脈を持たない、新しいセッションで始める。再開した実行は、同じ役割の前のセッションを続ける。
   * 前のセッションを続けず、空のセッションで始め直すときは、`options.fresh` を渡す。役割の費用と時間は、残る。
   * 費用と時間は、実行の合計に入り、実行の上限が効く。主のセッションの ID(`usage.sessionId()`)は変えない。
   * 最後の文は、入力待ちの止まりに残さず、上限に達した PR の本文にも使わない(`onWorkCompleted`)。読んだ場所の確かめも、書かない。
   * 起動の名前は、役割ごとの名前(`launchLabelOfRole`)である。起動に名前(`label`)を渡せば、それを使う。
   *
   * 主のセッションと、同じ作業のフォルダと、同じ拡張(本体、プロダクト、リポジトリの重ね)を使う。
   * `work` は、道具を絞らず、作業のフォルダに書ける。差分を読むだけの役割(レビュー)は、`read` か `answer` だけを使い、`work` を使わない。
   * 実行の上限を使い切ったときは `RunFailure`、役割の上限を使い切ったときは `SessionCapReached` を投げる。
   *
   * @param role セッションの役割。
   * @param options 上限と、始め直すか。
   * @returns 呼ぶたびに、同じセッションを続けるもの。
   * @throws 上限の値が有限の数でないとき。
   */
  secondarySession(
    role: SecondarySessionRole,
    options?: SecondarySessionOptions,
  ): AgentSession;
  /**
   * 主のセッションを続けたまま、段だけの上限(`StageCap`)を掛けたセッションを返す。
   *
   * 呼んだ時点からの増え分に上限を掛ける(`RunUsage.capMain`)。起動の道具、拡張、セッションの ID は、主のセッションと同じである。
   * 最後の文(`onWorkCompleted`)も、直す段では同じに残す。画面を見る段では残さない。作業の要約や問いを、画面の報告で消さないためである。
   * 実行の上限を使い切ったときは `RunFailure`、段の上限を使い切ったときは `SessionCapReached` を投げる。
   *
   * @param cap 段の上限。
   * @param stage 上限を掛ける段。省くと、直す段。
   * @returns 主のセッションを続けるもの。
   */
  cappedSession(cap: StageCap, stage?: MainStage): AgentSession;
  readonly stop: RunStop;
  /**
   * 主のセッションの `work` が最後に完了したときの、エージェントの最後の文。
   *
   * 一度も完了していなければ null。再開した実行は、再開してから完了した分だけを持つ。
   * PR の文を書く段が上限に達したとき、本文の代わりに使う(`writePrText`)。
   */
  readonly lastMessage: { readonly current: string | null };
};

export const MS_PER_MINUTE = 60_000;

// 失敗の詳細とエージェントへの直しの依頼に残す、コマンドの出力の長さ(文字数)。省いたことを言う1行も、この長さに含む。
const OUTPUT_TAIL_LIMIT = 4000;

// 行の途中で切るときの1行の、数の桁を最大に見積もった長さ。
const CUT_MARKER_ROOM = 100;

// 行の頭までの、終わった行の数。
function linesBefore(output: string, head: number): number {
  return output.slice(0, head).split("\n").length - 1;
}

// 省いた行の数を言う1行。改行で終わる。
function omittedLinesMarker(lines: number): string {
  return `... ${lines} earlier ${lines === 1 ? "line" : "lines"} omitted\n`;
}

/**
 * コマンドの出力の末尾を返す。
 *
 * 長さは、省いたことを言う1行を含めて、上限(4000字)までにする。
 * 上限を超えるときは、行の頭から始まる末尾を残し、先頭に、省いた行の数を言う1行(`... 352 earlier lines omitted`)を付ける。
 * 行の頭から残せる分が、上限の半分に満たないときは(長い行が、末尾に近いとき)、行の頭にこだわらず、行の途中から文字で切る。長い行の中身を、まるごと省かないため。
 * 先頭には、省いた文字の数と、行の途中で切ったことを言う1行を付ける。
 * 先頭の1行は、リポジトリの出力と同じ文字の並びでも、偽れる。表示と、エージェントへの頼みの区切りの中にだけ使うので、判断には使わない。
 *
 * @param output コマンドの出力。
 * @returns 上限までの文字列。上限以下の出力は、そのまま返す。
 */
export function outputTail(output: string): string {
  if (output.length <= OUTPUT_TAIL_LIMIT) return output;
  let start = output.length - OUTPUT_TAIL_LIMIT;
  for (;;) {
    const head =
      output[start - 1] === "\n" ? start : output.indexOf("\n", start) + 1;
    // 行の頭が見つからないか(`indexOf` の -1 から 0 になる)、行の頭から残せる分が、上限の半分に満たないなら、文字で切る。
    // 長い行を、まるごと省くと、その行の中身が、残らないため。
    if (head === 0 || output.length - head < OUTPUT_TAIL_LIMIT / 2) {
      return cutByCharacters(output);
    }
    const marker = omittedLinesMarker(linesBefore(output, head));
    const room = OUTPUT_TAIL_LIMIT - marker.length;
    if (output.length - head <= room) return `${marker}${output.slice(head)}`;
    // 収まらなかった分(省いた行を言う1行の長さ)だけ、始まりを後ろへ送る。次の行の頭は、今の頭より必ず後になる。
    start = output.length - room;
  }
}

// 行の途中から、文字数で切った末尾。先頭に、省いた文字の数と、行の途中で切ったことを言う1行を付ける。
function cutByCharacters(output: string): string {
  const kept = output.slice(-(OUTPUT_TAIL_LIMIT - CUT_MARKER_ROOM));
  const omitted = output.length - kept.length;
  return `... ${omitted} earlier characters omitted (cut in the middle of a line)\n${kept}`;
}

/**
 * 実行が、役割のセッションで、いままでに使った金額と時間の合計を読む。まだ使っていなければ 0。
 *
 * 新しいセッションで始め直した後の分(`fresh`)と、中断した前の入口の分を含む。
 *
 * @param context 実行と、その保存先。
 * @param role セッションの役割。
 */
export function roleUsageOf(
  context: Pick<RunContext, "deps" | "run">,
  role: SecondarySessionRole,
): { readonly costUsd: number; readonly activeMs: number } {
  const session = context.deps.runSessions
    .list(context.run.id)
    .find((one) => one.role === role);
  return { costUsd: session?.costUsd ?? 0, activeMs: session?.activeMs ?? 0 };
}

/**
 * 実行の金額か時間の残りを読む。使い切っていれば、数えるものが投げる失敗を、0 に読み替える。
 *
 * 残りが足りないときに、失敗にせず、見送る段が使う。
 *
 * @param read 残りを読む関数(`RunUsage` の `budgetLeft` か `timeLeft`)。
 * @returns 残り。
 */
export function leftOf(read: () => number): number {
  try {
    return read();
  } catch (error) {
    if (error instanceof RunFailure) return 0;
    throw error;
  }
}

/**
 * 実行の金額と時間の残りを読む。使い切っていれば 0。
 *
 * @param context 実行。
 */
export function runLeftOf({ usage }: Pick<RunContext, "usage">): RunLeft {
  return {
    budgetUsd: leftOf(() => usage.budgetLeft()),
    timeMs: leftOf(() => usage.timeLeft()),
  };
}

/**
 * 実行の、いまの段階を読む。
 *
 * 段階は、実行の記録に書かれる(`setPhase` と、直しの段階を書く検証)。実行の準備の時点で持つ `run` は、古くなるので、起動のたびに読み直す。
 * 記録を読めなければ(実行の行が消えたとき)、持っている `run` の段階を返す。
 *
 * @param context 実行と、その保存先。
 * @returns いまの段階。
 */
export function currentPhase(
  context: Pick<RunContext, "deps" | "run">,
): RunPhase {
  return context.deps.runs.findById(context.run.id)?.phase ?? context.run.phase;
}

/**
 * 実行の段階を書く。
 *
 * @param context 実行と、その保存先。
 * @param phase 新しい段階。
 */
export function setPhase(
  context: Pick<RunContext, "deps" | "run">,
  phase: RunPhase,
): void {
  context.deps.runs.update(context.run.id, { phase });
}

/**
 * 実行の結果を書き、タスクを進行中から確認待ちへ戻す。
 *
 * 実行とタスクは、1つのトランザクションで移す。間で止まると、実行だけが終わり、タスクが進行中のまま残るため。
 * 書き終えるまで await を挟まない。止めた後に、結果を書かないため。
 *
 * @param context 実行と、その保存先。
 * @param reason 履歴に残す理由。
 * @param at 終わった時刻。履歴と、実行の `finishedAt` に、同じ値を書く。
 * @param changes 実行に書く結果。`finishedAt` は、`at` で上書きする。
 * @returns 移したら true。タスクが先に進行中から動かされていれば、何も書かずに false。
 */
export function moveToInReview(
  context: Pick<RunContext, "deps" | "run">,
  reason: StatusChangeReason,
  at: Date,
  changes: Omit<RunChanges, "finishedAt">,
): boolean {
  const { deps, run } = context;
  return deps.workItems.setStatus(run.workItemId, "running", "in_review", {
    at,
    actor: "factory",
    reason,
    runId: run.id,
    run: { ...changes, finishedAt: at },
  });
}

/**
 * 成功した実行を終え、タスクを確認待ちへ戻す(`moveToInReview`)。
 *
 * タスクが先に動かされていれば、実行だけを成功にし、そのことを失敗の詳細に残す。
 * 成功は、すでに終えた作業(PR の作成と更新、答え)の結果なので、取り消さない。
 *
 * @param context 実行と、その保存先。
 * @param reason 履歴に残す理由。
 * @param at 終わった時刻。
 * @param succeeded 実行に書く成功の結果。`finishedAt` は、`at` で上書きする。
 * @param notes 失敗の詳細に先に並べる文。タスクが先に動かされたときの文は、この後に足す。
 */
export function finishInReview(
  context: Pick<RunContext, "deps" | "run">,
  reason: StatusChangeReason,
  at: Date,
  succeeded: Omit<RunChanges, "finishedAt">,
  notes: readonly string[] = [],
): void {
  if (moveToInReview(context, reason, at, succeeded)) return;
  context.deps.runs.update(context.run.id, {
    ...succeeded,
    finishedAt: at,
    failureDetail: [...notes, "work item moved before review"].join("\n\n"),
  });
}
