/**
 * サーバーの API の応答から取った型。`shared/` の関数が受け取る値の形である。
 *
 * 型は `AppType`(Hono RPC)から導くので、サーバーの応答が変わると、ここを使う関数が型検査で落ちる。
 * サーバーの値を import するのは型だけで、実行時には何も読まない。
 */
import type { hc, InferRequestType, InferResponseType } from "hono/client";

import type { AppType } from "@/server/presentation/api";

type Client = ReturnType<typeof hc<AppType>>;
type WorkItemsRoute = Client["api"]["work-items"];

/** 一覧に並べる作業項目。説明は持たない。 */
export type WorkItemSummary = InferResponseType<
  WorkItemsRoute["$get"],
  200
>["items"][number];

/** 作業項目の種別。 */
export type WorkItemKind = WorkItemSummary["kind"];

/** 作業項目の状態。 */
export type WorkItemStatus = WorkItemSummary["status"];

/** 作業項目を作った入口。 */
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

/** 待機中の項目に、ファクトリーが着手できない理由。 */
export type StartBlocker = NonNullable<WorkItemSummary["startBlocker"]>;

/** 設定のファイルがなくて着手できない項目に添える、リポジトリの準備の状況。 */
export type ItemPreparation = NonNullable<WorkItemSummary["preparation"]>;

/** `.afk-factory/config.json` の、誤りの1か所。 */
export type ConfigIssue = NonNullable<
  WorkItemDetail["configIssues"]
>["items"][number];

/** 未完了の一覧と、終わった項目の数。 */
export type WorkItemList = InferResponseType<WorkItemsRoute["$get"], 200>;

/** 終わった(完了か中止の)項目の一覧の1回分。`hasMore` は、続きの項目があるか。 */
export type FinishedList = InferResponseType<
  WorkItemsRoute["done"]["$get"],
  200
>;

/** 作業項目1件の全体。説明を含む。 */
export type WorkItemDetail = InferResponseType<
  WorkItemsRoute[":id"]["$get"],
  200
>;

/** 作業項目の実行1回の記録。 */
export type Run = InferResponseType<
  WorkItemsRoute[":id"]["runs"]["$get"],
  200
>["items"][number];

/** 一覧に並べるプロダクト。生きているものだけで、作った順に並ぶ。 */
export type ProductSummary = InferResponseType<
  Client["api"]["products"]["$get"],
  200
>["items"][number];

/** 追加のダイアログが種別を絞るのに使う、登録したリポジトリ1つの状態。 */
export type RepositorySetup = InferResponseType<
  Client["api"]["repository-setups"]["$get"],
  200
>["items"][number];

/** 期間の数字。出せない数字は null。 */
export type Metrics = InferResponseType<Client["api"]["metrics"]["$get"], 200>;

/** 追加と更新の API が 400 で返す、項目ごとのエラー。 */
export type ApiFieldError = InferResponseType<
  WorkItemsRoute["$post"],
  400
>["errors"][number];

/** ファクトリー全体の今の状態。 */
export type Factory = InferResponseType<Client["api"]["factory"]["$get"], 200>;

type ProductsRoute = Client["api"]["products"];

/** 設定の案の承認で送る設定。`.afk-factory/config.json` の中身になる。 */
export type ApprovalConfig = InferRequestType<
  ProductsRoute[":id"]["repositories"][":repositoryId"]["preparation"]["approve"]["$post"]
>["json"]["config"];

/** 設定の案の承認の、欄の誤りの1件。`field` は本文の中の位置(`config.checks.2.name` など)。 */
export type ApprovalFieldError = InferResponseType<
  ProductsRoute[":id"]["repositories"][":repositoryId"]["preparation"]["approve"]["$post"],
  400
>["errors"][number];

type AwaitingApproval = Extract<
  NonNullable<
    InferResponseType<
      ProductsRoute[":id"]["$get"],
      200
    >["repositories"][number]["preparation"]
  >,
  { kind: "awaiting_approval" }
>;

/** 人に見せる設定の案。理由と出どころは、エージェントが書いたもので、確かめていない。 */
export type ShownDraft = AwaitingApproval["draft"];

/** 承認待ちの案に添える、確かめが通らずに戻った理由などの知らせ。 */
export type PreparationNotice = NonNullable<AwaitingApproval["notice"]>;
