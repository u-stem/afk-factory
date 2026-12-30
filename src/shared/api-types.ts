/**
 * サーバーの API の応答から取った型。`shared/` の関数が受け取る値の形である。
 *
 * 型は `AppType`(Hono RPC)から導くので、サーバーの応答が変わると、ここを使う関数が型検査で落ちる。
 * サーバーの値を import するのは型だけで、実行時には何も読まない。
 */
import type { hc, InferResponseType } from "hono/client";

import type { AppType } from "@/server/presentation/api";

type Client = ReturnType<typeof hc<AppType>>;
type WorkItemsRoute = Client["api"]["work-items"];

/** 一覧に並べるタスク。説明は持たない。 */
export type WorkItemSummary = InferResponseType<
  WorkItemsRoute["$get"],
  200
>["items"][number];

/** タスクの種別。 */
export type WorkItemKind = WorkItemSummary["kind"];

/** タスクの状態。 */
export type WorkItemStatus = WorkItemSummary["status"];

/** タスクを作った入口。 */
export type WorkItemSource = WorkItemSummary["source"];

/** 一覧の行に出す、最新の実行の要約。 */
export type WorkItemRunSummary = NonNullable<WorkItemSummary["run"]>;

/** 実行が今どの段階にいるか。 */
export type RunPhase = WorkItemRunSummary["phase"];

/** 実行の結果。終わるまでは `running`。 */
export type RunResult = WorkItemRunSummary["result"];

/** 実行が失敗した理由の種類。 */
export type FailureKind = NonNullable<WorkItemRunSummary["failureKind"]>;

/** 実行を一時停止した理由。 */
export type PauseReason = NonNullable<WorkItemRunSummary["pauseReason"]>;

/** PR をマージせずに閉じた理由。 */
export type CloseReason = NonNullable<Run["closeReason"]>;

/** 調査報告の確信度の段。 */
export type ReportConfidence = NonNullable<
  NonNullable<Run["report"]>["confidence"]
>;

/** レビュー報告。指摘、概要、方式と、レビューした先頭のコミットを持つ。 */
export type ReviewReport = NonNullable<Run["reviewReport"]>;

/** レビュー報告の指摘1件。 */
export type ReviewFinding = ReviewReport["findings"][number];

/** タスクに、ファクトリーが着手できない理由。 */
export type StartBlocker = NonNullable<WorkItemSummary["startBlocker"]>;

/** `.afk-factory/config.json` の、誤りの1か所。 */
export type ConfigIssue = NonNullable<
  WorkItemDetail["configIssues"]
>["items"][number];

/** 拡張リポジトリの、悪いファイルの1か所。 */
export type ExtensionIssue = NonNullable<
  WorkItemDetail["extensionIssues"]
>["items"][number];

/** 終わっていないタスクの一覧と、終わったタスクの数。 */
export type WorkItemList = InferResponseType<WorkItemsRoute["$get"], 200>;

/** 終わった(完了か中止の)タスクの一覧の1回分。`hasMore` は、続きのタスクがあるか。 */
export type FinishedList = InferResponseType<
  WorkItemsRoute["done"]["$get"],
  200
>;

/** タスク1件の全体。説明を含む。 */
export type WorkItemDetail = InferResponseType<
  WorkItemsRoute[":id"]["$get"],
  200
>;

/** PR のマージで完了したタスクの、元の Issue が残っていることの知らせ。 */
export type IssueLeftover = NonNullable<WorkItemDetail["issueLeftover"]>;

/** 元の Issue が残っているタスクの、一覧の1行。 */
export type LeftoverIssue = InferResponseType<
  WorkItemsRoute["leftover-issues"]["$get"],
  200
>["items"][number];

/** 確認待ちのタスクの PR の、CI の失敗1つ。先頭のコミットごとに1つある。 */
export type CiRepair = WorkItemDetail["ciRepairs"][number];

/** 確認待ちのタスクの PR が、レビューと修正依頼と CI の失敗の扱いの何を待っているか。理由、止めているもの、次に動く側を持つ。 */
export type PullRequestWait = NonNullable<WorkItemDetail["pullRequestWait"]>;

/** 並んでいる修正依頼を止めているものと、それを解く側。 */
export type ChangeRequestStop = NonNullable<
  NonNullable<WorkItemDetail["changeRequest"]>["wait"]
>;

/** タスクの実行1回の記録。 */
export type Run = InferResponseType<
  WorkItemsRoute[":id"]["runs"]["$get"],
  200
>["items"][number];

/** 最新の実行が使う VM の様子。 */
export type RunSandbox = NonNullable<
  InferResponseType<WorkItemsRoute[":id"]["sandbox"]["$get"], 200>["sandbox"]
>;

/** VM の中の、メモリとコンテナの様子。 */
export type SandboxUsage = NonNullable<
  Extract<RunSandbox, { state: "running" }>["usage"]
>;

/** VM の中のコンテナの1つ。 */
export type ContainerUsage = NonNullable<SandboxUsage["containers"]>[number];

/** Docker を使う作業の、準備と VM の様子。 */
export type DockerOverview = InferResponseType<
  Client["api"]["docker"]["$get"],
  200
>;

/** 実行の作業ログ。エージェントの出力を整えたもので、`headCut` は、大きいので先頭を読まなかったか。 */
export type WorkLog = InferResponseType<
  WorkItemsRoute[":id"]["runs"][":runId"]["log"]["$get"],
  200
>;

/** 作業ログの1件。ファイルの順に並ぶ。 */
export type WorkLogEntry = WorkLog["entries"][number];

/** 修正依頼の中身1件。実行の記録の `changeRequest` が並べる。 */
type ChangeRequestEntry = NonNullable<Run["changeRequest"]>["entries"][number];

/** 修正の実行が、依頼の中身1件に返した答えの種類。 */
export type EntryReplyKind = NonNullable<ChangeRequestEntry["reply"]>["kind"];

/** 答えの GitHub への返信の投稿の記録。失敗か中止の知らせの記録も、同じ形である。 */
export type ReplyPost = NonNullable<
  NonNullable<ChangeRequestEntry["reply"]>["post"]
>;

/** 一覧に並べるプロダクト。生きているものだけで、作った順に並ぶ。 */
export type ProductSummary = InferResponseType<
  Client["api"]["products"]["$get"],
  200
>["items"][number];

/** 追加のダイアログが種別を絞ることと、追加と編集のダイアログが録画の欄を出すかを決めることに使う、登録したリポジトリ1つの状態。 */
export type RepositorySetup = InferResponseType<
  Client["api"]["repository-setups"]["$get"],
  200
>["items"][number];

/** 期間の数字。出せない数字は null。 */
export type Metrics = InferResponseType<Client["api"]["metrics"]["$get"], 200>;

/** 期間の数字を、連続する区切りごとに分けたもの。古い順。 */
export type MetricsSeries = InferResponseType<
  Client["api"]["metrics"]["series"]["$get"],
  200
>;

/** 繰り返している失敗の報告。 */
export type RepeatedFailures = InferResponseType<
  Client["api"]["repeated-failures"]["$get"],
  200
>;

/** 監査の提案の一覧。回数の多い順。 */
export type AuditProposals = InferResponseType<
  Client["api"]["audit-proposals"]["$get"],
  200
>;

/** 監査の提案1つ。期間の中の回数と、根拠を持つ。 */
export type AuditProposal = AuditProposals["proposals"][number];

/** 監査の提案1つの詳細。案を挙げた指摘の文を持つ。 */
export type AuditProposalDetail = InferResponseType<
  Client["api"]["audit-proposals"][":number"]["$get"],
  200
>;

/** 提案の扱い。`open`(未決)、`accepted`(対応する)、`dismissed`(見送る)。 */
export type AuditProposalTreatment = AuditProposal["treatment"];

/** 提案を挙げた指摘の重さ。 */
export type AuditSeverity = AuditProposal["severity"];

type AuditDefectRoutes = Client["api"]["audit-defects"];

/** 監査が見つけた不具合の1件。一覧が返す形で、本文と参照は持たない。 */
export type AuditDefect = InferResponseType<
  AuditDefectRoutes["$get"],
  200
>["defects"][number];

/** 監査が見つけた不具合1件の詳細。本文と参照は、監査のエージェントが書いた文である。 */
export type AuditDefectDetail = InferResponseType<
  AuditDefectRoutes[":number"]["$get"],
  200
>;

/** 設定の履歴。新しい順。`hasMore` は、上限より古い変更が、期間の中に残っているか。 */
export type SettingChanges = InferResponseType<
  Client["api"]["setting-changes"]["$get"],
  200
>;

/** 設定の履歴の1行。読めた行か、読めなかった行。 */
export type SettingChangeItem = SettingChanges["items"][number];

/** 設定の履歴の、読めた1行。 */
export type SettingChange = Extract<SettingChangeItem, { changedAt: string }>;

/** 登録の前の確かめの答え。`ready` は、足りないものがなく、エージェントが判断を返したか。 */
export type WorkItemReadiness = InferResponseType<
  WorkItemsRoute["readiness"]["$post"],
  200
>;

/** 登録の前の確かめが挙げる、足りないもの1件。 */
export type ReadinessItem = WorkItemReadiness["items"][number];

/** エージェントが判断を返したか。返さなかったときは、その理由。 */
export type ReadinessAgent = WorkItemReadiness["agent"];

/** 追加と更新の API が 400 で返す、項目ごとのエラー。 */
export type ApiFieldError = InferResponseType<
  WorkItemsRoute["$post"],
  400
>["errors"][number];

/** ファクトリー全体の今の状態。 */
export type Factory = InferResponseType<Client["api"]["factory"]["$get"], 200>;

/** 終えた離席の要約。あなたの番、進んだこと、お知らせ、作業の時間と費用を持つ。 */
export type AwaySummary = NonNullable<
  InferResponseType<Client["api"]["away"]["last"]["$get"], 200>
>;

/** 離席の要約の1行(タスク)。 */
export type AwayItemRow = AwaySummary["turns"][number];

/** 離席の要約の「お知らせ」の1件。 */
export type AwayNotice = AwaySummary["notices"][number];

/** 離席の間に流れた点検の、1つの結果の件数。 */
export type ScheduledCheckCount = Extract<
  AwayNotice,
  { kind: "scheduled_checks" }
>["counts"][number];

/** 続いている離席の様子。離席中でなければ、ファクトリーの状態の `away` は null。 */
export type AwayView = NonNullable<Factory["away"]>;

/** ラベルを付けた Issue と PR の読み込みの様子。ファクトリーの状態の `githubIntake` と、今すぐ読む操作の答えが、同じ形である。 */
export type GithubIntake = Factory["githubIntake"];
