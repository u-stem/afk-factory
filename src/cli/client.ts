import { hc, type InferRequestType } from "hono/client";

import { CliError, failure, unreachable, usageError } from "@/cli/errors";
import { excerpt } from "@/cli/lib/text";
import type { AppType } from "@/server/presentation/api";
import type { ConflictReason } from "@/server/presentation/conflict-reasons";
import {
  type AuditRequestConflict,
  auditRequestConflictOf,
  type CloseAndCancelConflict,
  closeAndCancelConflictOf,
  type CloseAndRetryConflict,
  closeAndRetryConflictOf,
  closeFailureCodeOf,
  type CompleteNoChangeConflict,
  completeNoChangeConflictOf,
  type ConfirmConflict,
  confirmConflictOf,
  type ContinueConflict,
  continueConflictOf,
  isReviewPostReadFailed,
  isSplitNotRetryable,
  type LeftoverIssueConflict,
  leftoverIssueConflictOf,
  type RequestConflictReason,
  requestConflictReasonOf,
  type RereviewConflict,
  rereviewConflictOf,
  type ResolutionConflictReason,
  resolutionConflictReasonOf,
  type ReviewPostConflict,
  reviewPostConflictOf,
} from "@/shared/action-conflict-text";
import type {
  ApiFieldError,
  AuditProposals,
  AuditProposalTreatment,
  CloseReason,
  Factory,
  FinishedList,
  GithubIntake,
  LeftoverIssue,
  Metrics,
  MetricsSeries,
  ProductSummary,
  RepeatedFailures,
  Run,
  RunSandbox,
  SettingChanges,
  WorkItemDetail,
  WorkItemList,
  WorkItemReadiness,
} from "@/shared/api-types";
import { APP_NAME, COMMAND_NAME } from "@/shared/app-name";
import {
  noBody,
  type NoExtraStatus,
  type ReadableResponse,
  readResponse,
  type StatusRules,
  tolerant,
  unexpectedStatus,
} from "@/shared/response-reading";
import { MAX_REQUEST_BODY_BYTES } from "@/shared/server-limits";

/** HTTP を送る関数。本物は `fetch`、テストでは偽物を渡す。 */
export type Transport = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

/** 既定の接続先。`bun start` の URL である(`docs/reference/running.md` の「起動」)。 */
export const DEFAULT_URL = "http://127.0.0.1:23500";

type Client = ReturnType<typeof hc<AppType>>;
type WorkItemsRoute = Client["api"]["work-items"];
type WorkItemRoute = WorkItemsRoute[":id"];

// 応答の型は、画面と同じ `shared/api-types` から導く。コマンドが読みやすいよう、ここからも出す。
export type { FinishedList, Run, RunSandbox, WorkItemDetail, WorkItemList };

/** プロダクトの要約。 */
export type Product = ProductSummary;

/** 追加の入力。入口(`source`)は、クライアントが `cli` に決める。 */
export type AddInput = Omit<
  InferRequestType<WorkItemsRoute["$post"]>["json"],
  "source"
>;

/** 登録の前の確かめの入力。追加の入力と同じ形である。 */
type CheckInput = Omit<AddInput, "causedBy" | "startAfter" | "recording">;

/** 変更の入力。送った項目だけを変える。 */
export type UpdateInput = InferRequestType<WorkItemRoute["$patch"]>["json"];

/** タスクの状態を変える操作。 */
export type ItemAction =
  "retry" | "hold" | "release" | "pause" | "resume" | "cancel" | "uncancel";

/**
 * タスクを指す操作の結果。`conflict` は、今の状態ではできないこと。
 *
 * `reason` は、サブタスクに分けたタスクのやり直しを断ったときだけ持つ(`split_not_retryable`)。
 */
type ActionResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict"; readonly reason?: "split_not_retryable" };

/** 入力が決まりに合わなかったときの、欄ごとの誤り。 */
export type FieldErrors = readonly ApiFieldError[];

/** 区切った期間の数字の問い合わせ。`until` を省くと今日までである。 */
type MetricsSeriesQuery = {
  readonly since: string;
  readonly until: string | undefined;
  readonly by: InferRequestType<
    Client["api"]["metrics"]["series"]["$get"]
  >["query"]["by"];
};

/** 区切った期間の数字の結果。`invalid` は、区切りが多すぎるか、始まりが今日より後であること。CLI は、誤りの欄だけを読む。 */
type MetricsSeriesResult =
  | { readonly kind: "ok"; readonly series: MetricsSeries }
  | {
      readonly kind: "invalid";
      readonly errors: readonly { readonly field: string }[];
    };

/** 繰り返している失敗の結果。`invalid` は、サーバーが断った問い合わせ(claude の版の形)。 */
type RepeatedFailuresResult =
  | { readonly kind: "ok"; readonly report: RepeatedFailures }
  | { readonly kind: "invalid"; readonly errors: FieldErrors };

/** 追加の結果。 */
type AddResult =
  | { readonly kind: "ok"; readonly id: string }
  | { readonly kind: "invalid"; readonly errors: FieldErrors };

/**
 * 提案の扱いを変えた結果。
 *
 * - `ok`: 変えた。`workItem` は、そのとき作ったタスク。作らなかったときは undefined
 * - `invalid`: 案から作るタスクが決まりに合わず、扱いを変えなかったこと
 */
type SetAuditProposalTreatmentResult =
  | {
      readonly kind: "ok";
      readonly workItem:
        { readonly id: string; readonly number: number } | undefined;
    }
  | { readonly kind: "not_found" }
  | { readonly kind: "invalid"; readonly errors: FieldErrors };

/** 登録の前の確かめの結果。`busy` は、ほかの確かめが動いていて、受けなかったこと。 */
type CheckResult =
  | { readonly kind: "ok"; readonly readiness: WorkItemReadiness }
  | { readonly kind: "invalid"; readonly errors: FieldErrors }
  | { readonly kind: "busy" };

/** 変更の結果。 */
export type UpdateResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "invalid"; readonly errors: FieldErrors };

/** 修正依頼を出した結果。`conflict` の `reason` は、API が 409 で返した理由の名前。知らない理由は undefined。 */
type RequestChangesResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "invalid"; readonly errors: FieldErrors }
  | {
      readonly kind: "conflict";
      readonly reason: RequestConflictReason | undefined;
    };

/** 衝突の解消を頼んだ結果。`conflict` の `reason` は、API が 409 で返した理由の名前。知らない理由は undefined。 */
type ResolveConflictResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | {
      readonly kind: "conflict";
      readonly reason: ResolutionConflictReason | undefined;
    };

/** 並んでいる修正依頼を取り下げた結果。 */
type WithdrawResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict"; readonly reason: ConflictReason };

/**
 * PR を閉じてやり直した結果と、PR を閉じて中止にした結果。違いは、断られ方(`Conflict`)だけである。
 *
 * - `conflict`: 今の状態ではできないこと。`reason` で、PR を閉じる前に断られたか、閉じた後に止まったかが分かる
 * - `close_failed`: gh が終わりを返し、PR を閉じなかった。何も変わっていない
 * - `close_unconfirmed`: gh が終わりを返さなかった。PR が閉じたかは分からない
 */
type ClosePullRequestResult<Conflict> =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict"; readonly reason: Conflict }
  | { readonly kind: "close_failed" }
  | { readonly kind: "close_unconfirmed" };

type CloseAndRetryResult = ClosePullRequestResult<CloseAndRetryConflict>;

type CloseAndCancelResult = ClosePullRequestResult<CloseAndCancelConflict>;

/** 確認待ちの調査を完了にした結果。`conflict` の `reason` で、完了にできなかったか、確かめた結果から変わっていたかが分かる。 */
type ConfirmResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict"; readonly reason: ConfirmConflict };

/**
 * 投稿していないレビューを、あとから GitHub に投稿するよう頼んだ結果。
 *
 * - `conflict`: 今の状態では頼めないこと。`reason` で、状態の食い違いか、PR の側の理由かが分かる
 * - `read_failed`: GitHub で PR を読めなかった。何も変わっていない
 */
type RequestReviewPostResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict"; readonly reason: ReviewPostConflict }
  | { readonly kind: "read_failed" };

/**
 * 省いて完了にした再レビューを頼んだ結果。
 *
 * - `not_found`: タスクがない(削除したタスクを含む)
 * - `conflict`: 今の状態では頼めないこと。`reason` で、どの条件を外れたかが分かる
 * - `read_failed`: GitHub で PR を読めなかった。何も変わっていない
 */
type RequestRereviewResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict"; readonly reason: RereviewConflict }
  | { readonly kind: "read_failed" };

/**
 * 完了したタスクの、マージした PR の監査を頼んだ結果。
 *
 * - `ok`: 監査を足した。`id` と `number` は、足した監査のタスク
 * - `conflict`: 今の状態では頼めないこと。`reason` で、完了でないか、もう監査してあるか、リポジトリの登録先を決められないか、記録を読めないかが分かる
 */
type RequestAuditResult =
  | {
      readonly kind: "ok";
      readonly id: string;
      readonly number: number;
    }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict"; readonly reason: AuditRequestConflict };

/** 入力待ちのタスクを続けた結果。`conflict` の `reason` で、今は続けられないか、見せた止まりから変わっていたかが分かる。 */
type ContinueResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "invalid"; readonly errors: FieldErrors }
  | { readonly kind: "conflict"; readonly reason: ContinueConflict };

/** 入力待ちのタスクを、変更不要で完了にした結果。`conflict` の `reason` で、今は完了にできないか、見せた止まりから変わっていたか、作業のフォルダに変更が残っているかが分かる。 */
type CompleteNoChangeResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict"; readonly reason: CompleteNoChangeConflict };

/** マージの後に残った元の Issue を、閉じるか残すかを選んだ結果。閉じる方の `ok` は、頼みを受けたことだけを表す。 */
type DecideLeftoverIssueResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict"; readonly reason: LeftoverIssueConflict };

/**
 * CLI が使える操作。サーバーの API のうち、CLI に出すものだけを並べる。
 *
 * 予算と上限の変更、プロダクトとリポジトリの管理は含めない。画面だけに残す操作を、型の上で呼べなくするため。
 * 自動進行は `setAutoRun` だけで、ほかの設定には触れない。
 */
export type AfkApi = {
  readonly listWorkItems: () => Promise<WorkItemList>;
  readonly listFinishedWorkItems: (query: {
    readonly limit: number;
    readonly productId: string | undefined;
  }) => Promise<FinishedList>;
  /** ないタスクなら undefined。 */
  readonly getWorkItem: (id: string) => Promise<WorkItemDetail | undefined>;
  /** ないタスクなら undefined。新しい順。 */
  readonly listRuns: (id: string) => Promise<readonly Run[] | undefined>;
  /** 最新の実行が使う VM の様子。VM がなければ null。ないタスクと、様子を読めないときと、VM を知らない古いサーバーでは undefined。 */
  readonly getRunSandbox: (
    id: string,
  ) => Promise<RunSandbox | null | undefined>;
  readonly addWorkItem: (input: AddInput, hold: boolean) => Promise<AddResult>;
  /** タスクを足す前に、人に質問せずに最後までやり遂げられるかを確かめる。何も足さない。エージェントを1回起こすので、答えまで時間がかかる。 */
  readonly checkWorkItemReadiness: (input: CheckInput) => Promise<CheckResult>;
  readonly updateWorkItem: (
    id: string,
    input: UpdateInput,
  ) => Promise<UpdateResult>;
  readonly moveWorkItem: (
    id: string,
    afterId: string | null,
  ) => Promise<ActionResult>;
  readonly deleteWorkItem: (id: string) => Promise<ActionResult>;
  readonly restoreWorkItem: (id: string) => Promise<ActionResult>;
  readonly act: (action: ItemAction, id: string) => Promise<ActionResult>;
  /** 確認待ちのタスクに、修正依頼を出す。出どころは、サーバーが人に決める。 */
  readonly requestChanges: (
    id: string,
    content: string,
  ) => Promise<RequestChangesResult>;
  /** 確認待ちのタスクの PR の、既定のブランチとの衝突を解消する依頼を並べる。修正依頼の1つで、出どころは、サーバーが人に決める。 */
  readonly resolveConflict: (id: string) => Promise<ResolveConflictResult>;
  /** 確認待ちのタスクの PR を閉じ、最初からやり直す。閉じた理由と、人が確かめた PR の番号は必須。 */
  readonly closeAndRetry: (
    id: string,
    reason: CloseReason,
    prNumber: number,
  ) => Promise<CloseAndRetryResult>;
  /** 確認待ちのタスクの PR を閉じ、タスクを中止にする。閉じた理由と、人が確かめた PR の番号は必須。 */
  readonly closeAndCancel: (
    id: string,
    reason: CloseReason,
    prNumber: number,
  ) => Promise<CloseAndCancelResult>;
  /** 確認待ちの調査を完了にする。人が確かめた結果の実行の ID は必須。 */
  readonly confirm: (id: string, runId: string) => Promise<ConfirmResult>;
  /** 投稿していないレビューを、あとから GitHub に投稿するよう頼む。人が確かめた結果の実行の ID は必須。書くのは、サーバーの見張りである。 */
  readonly requestReviewPost: (
    id: string,
    runId: string,
  ) => Promise<RequestReviewPostResult>;
  /** 細かい指摘だけだったので省いた再レビューを頼む。頼めたら、同じタスクが着手待ちに戻る。 */
  readonly requestRereview: (id: string) => Promise<RequestRereviewResult>;
  /** 完了したタスクの、マージした PR の監査を頼む。設定の「マージした PR の監査」には従わない。足すのは監査のタスクで、着手は調査と同じ決まりに従う。 */
  readonly requestAudit: (id: string) => Promise<RequestAuditResult>;
  /** 入力待ちのタスクに、補足を渡して続ける。人が見た止まりの ID は必須。補足なしは、空の文字列で渡す。 */
  readonly continueWorkItem: (
    id: string,
    inputRequestId: string,
    note: string,
  ) => Promise<ContinueResult>;
  /** 手つかずで止まった入力待ちのタスクを、変更不要で完了にする。人が見た止まりの ID は必須。`closeIssue` は、元の Issue も閉じるか。 */
  readonly completeNoChange: (
    id: string,
    inputRequestId: string,
    closeIssue: boolean,
  ) => Promise<CompleteNoChangeResult>;
  /** マージの後に残った元の Issue を、閉じる(`close`)か、残す(`keep`)。GitHub で閉じるのは、サーバーの見張りである。 */
  readonly decideLeftoverIssue: (
    id: string,
    action: "close" | "keep",
  ) => Promise<DecideLeftoverIssueResult>;
  /** 元の Issue の、本文の編集とコメントの追加の知らせを、確認済みにする。見た変化のいちばん新しい時刻(詳細の `issue.changes.latestAt`)は必須。それより新しい変化は、消えない。知らせがなくても成功する。 */
  readonly acknowledgeIssueChanges: (
    id: string,
    latestAt: string,
  ) => Promise<ActionResult>;
  /** 並んでいる修正依頼を取り下げる。 */
  readonly withdrawChangeRequest: (id: string) => Promise<WithdrawResult>;
  readonly listProducts: () => Promise<readonly Product[]>;
  readonly getFactory: () => Promise<Factory>;
  /** 期間の数字。日付は JST の暦にある `YYYY-MM-DD` で、省けばその側に端を置かない。形は、呼ぶ側が確かめる。 */
  readonly getMetrics: (period: {
    readonly since: string | undefined;
    readonly until: string | undefined;
  }) => Promise<Metrics>;
  /** 期間の数字を、始まりから順に、連続する区切りごとに返す。日付の決まりは `getMetrics` と同じで、形は、呼ぶ側が確かめる。 */
  readonly getMetricsSeries: (
    query: MetricsSeriesQuery,
  ) => Promise<MetricsSeriesResult>;
  /**
   * 期間の中で繰り返している失敗。日付の決まりは `getMetrics` と同じである。
   * `claudeCodeVersion` を渡すと、その版を使った実行だけを数える。版の形は、サーバーが確かめる。
   */
  readonly getRepeatedFailures: (query: {
    readonly since: string | undefined;
    readonly until: string | undefined;
    readonly claudeCodeVersion: string | undefined;
  }) => Promise<RepeatedFailuresResult>;
  /** PR のマージで完了した後に、元の Issue が残っているタスク。マージの新しい順。 */
  readonly listLeftoverIssues: () => Promise<readonly LeftoverIssue[]>;
  /** 期間の、監査の提案の一覧。日付の決まりは `getMetrics` と同じである。 */
  readonly getAuditProposals: (period: {
    readonly since: string | undefined;
    readonly until: string | undefined;
  }) => Promise<AuditProposals>;
  /**
   * 監査の提案の扱いを変える。案の番号は、いまある案の番号である。今の扱いと同じでも成功する。ない番号は `not_found`。
   * 「対応する」にしたとき、設定に行き先があれば、サーバーがタスクも足す。足したタスクは `workItem` で返る。
   */
  readonly setAuditProposalTreatment: (
    number: number,
    treatment: AuditProposalTreatment,
  ) => Promise<SetAuditProposalTreatmentResult>;
  /** 設定の履歴。新しい順に、上限の件数まで。日付の決まりは `getMetrics` と同じで、件数の範囲は、呼ぶ側が確かめる。 */
  readonly listSettingChanges: (query: {
    readonly since: string | undefined;
    readonly until: string | undefined;
    readonly limit: number;
  }) => Promise<SettingChanges>;
  /** 自動進行を入れるか切る。ほかの設定は送らない。 */
  readonly setAutoRun: (on: boolean) => Promise<void>;
  /** ラベルを付けた Issue と PR を、次の間隔を待たずに読むよう頼む。読み終えるのは待たず、頼んだ直後の様子を返す。 */
  readonly readGithubNow: () => Promise<GithubIntake>;
  /** 画面をサインインさせる、1回だけ使える番号を作る。`afktory open` が、開く URL に添える。 */
  readonly createSignInCode: () => Promise<string>;
};

/** 接続先に書ける名前。サーバーが `Host` として受ける名前と同じである(`server/presentation/request-guard.ts`)。 */
const LOOPBACK_HOSTS: readonly string[] = ["127.0.0.1", "localhost"];

/** 要求ごとに待つ時間の上限(ミリ秒)。超えたら、つなぎ直さずに止める。 */
export type Timeouts = {
  /** 読むだけの要求。サーバーは、処理中の要求を10秒(`Bun.serve` の idleTimeout)で切るので、それより少し長くする。 */
  readonly read: number;
  /** タスクを足す、直す、並べ替える、保留にするなど、すぐ終わる変更。 */
  readonly write: number;
  /**
   * 時間のかかる変更(やり直し、PR を閉じてやり直す、一時停止、再開、中止、中止の取り消し、削除、削除の取り消し)。
   * エージェントを止めたり、git や gh を待ったりする。サーバーが1回の要求を握る上限(MCP の入口の12分)に合わせる。
   */
  readonly slow: number;
};

/** 既定の待つ時間。 */
export const DEFAULT_TIMEOUTS: Timeouts = {
  read: 15_000,
  write: 30_000,
  slow: 12 * 60_000,
};

// 時間のかかる変更になる状態の操作。保留と保留の解除は、記録を書き換えるだけなので、含めない。
const SLOW_ACTIONS: ReadonlySet<ItemAction> = new Set([
  "retry",
  "pause",
  "resume",
  "cancel",
  "uncancel",
]);

// サーバーがアクセスキーを断った。多くは、サーバーと違う置き場の鍵を読んでいる。鍵の値は、書かない。
function unauthorized(base: string, keyPath: string | undefined): Error {
  return failure(
    `${APP_NAME} がアクセスキーを受け付けませんでした（HTTP 401、${base}）。`,
    [
      ...(keyPath === undefined ? [] : [`読んだ鍵のファイル: ${keyPath}`]),
      "サーバーと XDG_DATA_HOME が違うと、別のファイルを読みます。サーバーを起こした環境と、値を揃えてください。",
      "ファイルがなければ、サーバーを起こし直すと作られます。",
    ].join("\n"),
  );
}

// 想定外の応答。状態コードを示し、サーバーを起こし直すよう促す。
function unexpected(status: number, base: string): Error {
  if (status === 403) {
    return failure(
      `${APP_NAME} が要求を拒否しました（HTTP 403）。`,
      `接続先は 127.0.0.1 か localhost にしてください。今の接続先: ${base}`,
    );
  }
  if (status === 413) {
    return failure(
      `説明が大きすぎてサーバーが受け取れませんでした（HTTP 413）。要求の本文は ${MAX_REQUEST_BODY_BYTES / 1024} KiB までです。`,
      "説明を短くしてください。",
    );
  }
  return failure(
    `${APP_NAME} が想定外の応答を返しました（HTTP ${status}）。`,
    "git pull の後ならサーバーを再起動してください（bun start）。CLI とサーバーのバージョンが食い違っている可能性があります。",
  );
}

// 状態ごとの読み方のうち、操作をまたいで同じものの名前。表(`StatusRules`)の中で使う。
const OK = noBody({ kind: "ok" } as const);
const NOT_FOUND = noBody({ kind: "not_found" } as const);
const CONFLICT = noBody({ kind: "conflict" } as const);

// タスクを指す操作の表の土台。204 は成功、404 はタスクなし。
// 表には、ルートが返さない状態を書けない。ルートごとに、足す状態を選ぶ。
const FOUND_RULES = { 204: OK, 404: NOT_FOUND };

// 本文を送る操作の表の足し分。400 は CLI が送らない形なので、想定外にする。
const BODY_SENT_RULES = { ...FOUND_RULES, 400: unexpectedStatus };

// 今の状態ではできない(409)ことがある操作の表。
const ACTION_RULES = { ...BODY_SENT_RULES, 409: CONFLICT };

// 400。本文の `errors` が、欄ごとの誤り。
// `errors` が並びでない本文は、読み方の失敗として投げる。`resultOf` が、想定外の応答にする。
function invalidOf<Errors extends readonly unknown[]>(body: {
  readonly errors: Errors;
}) {
  if (!Array.isArray(body.errors)) {
    throw new TypeError("The body of the 400 has no errors array");
  }
  return { kind: "invalid" as const, errors: body.errors };
}

// 409。本文を、操作ごとの読み方(`read`)で、断られ方にする。
function conflictBy<Reason>(read: (body: unknown) => Reason) {
  return (body: unknown) => ({ kind: "conflict" as const, reason: read(body) });
}

const URL_HINT = `AFKTORY_URL には ${DEFAULT_URL} のような URL を書いてください。`;

/**
 * 接続先の URL を確かめる。
 *
 * タスクのタイトルや説明を、この Mac の外に出さないよう、`http` で、宛先が `127.0.0.1` か `localhost` の URL だけを受ける。
 * サーバーも、それ以外の宛先を断る(`server/presentation/request-guard.ts`)。
 *
 * @param text `AFKTORY_URL` の値。
 * @returns 末尾の `/` と、パスを除いた URL。`localhost` は `127.0.0.1` に置き換える。
 * @throws {CliError} 読めない URL、http でない URL、ループバックでない宛先のとき(使い方の誤り)。
 */
export function parseBaseUrl(text: string): string {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw usageError(`接続先の URL を読めません: ${excerpt(text)}`, URL_HINT);
  }
  if (url.protocol !== "http:") {
    throw usageError(
      `接続先は http の URL にしてください: ${excerpt(text)}`,
      `サーバーは http で待ち受けます。${URL_HINT}`,
    );
  }
  if (!LOOPBACK_HOSTS.includes(url.hostname)) {
    throw usageError(
      `接続先はこの Mac の中（127.0.0.1 か localhost）にしてください: ${excerpt(text)}`,
      "タスクのタイトルや説明をほかのマシンに送らないためです。サーバーもそれ以外の宛先を拒否します。",
    );
  }
  // `localhost` は `::1` にも解決されうる。サーバーは 127.0.0.1 だけで待ち受けるので、
  // `::1` の別の待ち受けに、内容と鍵が届かないようにする。
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  return url.origin;
}

// `fetch` が投げた失敗の `code`。Bun は、リダイレクトの拒否に `UnexpectedRedirect`、接続の拒否に `ECONNREFUSED` を付ける。
function codeOf(error: unknown): unknown {
  return typeof error === "object" && error !== null
    ? Reflect.get(error, "code")
    : undefined;
}

// 待った時間を、秒か分で書く。
function waited(ms: number): string {
  return ms < 60_000 ? `${ms / 1000}秒` : `${ms / 60_000}分`;
}

// 変える要求の答えを受け取れなかったときに添える文。
const MAY_HAVE_CHANGED_HINT = `変更の操作はサーバー側で完了している可能性があります。${COMMAND_NAME} list か ${COMMAND_NAME} show で確認してから、やり直してください。`;

// 送れなかった理由ごとに、文と次の手を決める。`changes` は、サーバーの記録を変える要求か。
// `harmless` は、何も変わっておらず、やり直せると言えるか。終了コードだけを分け、文は変えない。
function transportFailure(
  error: unknown,
  base: string,
  ms: number,
  changes: boolean,
  harmless: boolean,
): Error {
  const fail = harmless ? unreachable : failure;
  if (error instanceof DOMException && error.name === "TimeoutError") {
    const hint =
      "サーバーが重いか、止まっているかもしれません。少し待ってもう一度試してください。";
    return fail(
      `${APP_NAME} から、${waited(ms)}待っても答えがありませんでした（${base}）。`,
      changes ? `${hint}\n${MAY_HAVE_CHANGED_HINT}` : hint,
    );
  }
  if (codeOf(error) === "UnexpectedRedirect") {
    return failure(
      `${APP_NAME} の接続先が別の宛先へ移そうとしました（${base}）。`,
      "移し先には従いません。タスクの内容を別の宛先に送らないためです。\n接続先は AFKTORY_URL で確認してください。",
    );
  }
  // 変える要求が、拒まれたのでなく失敗したら、送った後に切れている。起動を促すと、そのままやり直してしまう。
  if (changes && codeOf(error) !== "ECONNREFUSED") {
    return fail(
      `${APP_NAME} との接続が、答えの前に切れました（${base}）。`,
      MAY_HAVE_CHANGED_HINT,
    );
  }
  // そのほかは、つながらなかったことにする。理由の文は、Bun の英語の文で、読んでも次の手が変わらないので、出さない。
  return fail(
    `${APP_NAME} に接続できませんでした（${base}）。`,
    "サーバーを起動してください: bun start\n別の接続先は AFKTORY_URL で指せます。",
  );
}

/**
 * サーバーの API を呼ぶクライアントを作る。
 *
 * 失敗は、つながらないとき、答えが遅いとき、リダイレクトされたとき、想定外の応答のときに `CliError` を投げる。
 * タスクがないことと、今の状態ではできないことは、結果の値で返す。
 * リダイレクトには従わない。タスクの内容を、接続先と別の宛先に送らないため。
 *
 * @param base 接続先の URL(`parseBaseUrl` を通したもの)。
 * @param transport HTTP を送る関数。
 * @param timeouts 要求ごとに待つ時間の上限。
 * @param accessKeyPath アクセスキーを読んだファイル。サーバーが鍵を断ったときの文に添える。省くと添えない。
 * @returns CLI が使える操作。
 */
export function createClient(
  base: string,
  transport: Transport,
  timeouts: Timeouts = DEFAULT_TIMEOUTS,
  accessKeyPath?: string,
): AfkApi {
  const api = hc<AppType>(base, { fetch: transport }).api;
  const items = api["work-items"];

  // 要求ごとに、待つ時間と、リダイレクトに従わない指定を付ける。失敗は、理由ごとの文にして終える。
  // `changes` は、サーバーの記録を変える要求か。省くと、読むだけの要求の時間(`read`)でなければ、変える要求とみなす。
  // 読むだけの要求は、記録を変えない。それ以外は、時間切れの後に、サーバーの側で済んでいるかもしれない。
  // この呼び出しで、サーバーに変更が届いたかもしれないか。届いた後は、何が失敗しても、何も変わっていないとは言えない。
  let mayHaveChanged = false;
  async function send<
    T extends {
      readonly clone: () => {
        readonly arrayBuffer: () => Promise<ArrayBuffer>;
      };
    },
  >(
    call: (options: { readonly init: RequestInit }) => Promise<T>,
    ms: number,
    changes = ms !== timeouts.read,
  ): Promise<T> {
    try {
      const response = await call({
        init: { signal: AbortSignal.timeout(ms), redirect: "error" },
      });
      mayHaveChanged ||= changes;
      // 本文を読む途中で切れるか、時間切れになるのも、通信の失敗にする。
      // ここで写しを読み切るので、この後に本文を読んでも、通信では失敗しない。
      await response.clone().arrayBuffer();
      return response;
    } catch (error) {
      // 読むだけの要求は、何も変えない。変える要求は、接続を拒まれたときだけ、届いていないと言える。
      const harmless =
        !mayHaveChanged && (!changes || codeOf(error) === "ECONNREFUSED");
      throw transportFailure(error, base, ms, changes, harmless);
    }
  }

  // 応答を、状態ごとの表で読む。表にない状態と、JSON でない本文は、別のものが答えているか、版が違う。
  // 読み方が `CliError` 以外を投げたときも、同じ扱いにする。`null` など、型と違う形の本文を読んだときである。
  async function resultOf<
    R extends ReadableResponse,
    Rules extends StatusRules<R, unknown> & NoExtraStatus<R, Rules>,
  >(response: R, rules: Rules) {
    const status: number = response.status;
    const outcome = await readResponse(response, rules).catch(
      (error: unknown) => {
        if (error instanceof CliError) throw error;
        throw unexpected(status, base);
      },
    );
    if (outcome.kind === "unexpected") {
      throw outcome.status === 401
        ? unauthorized(base, accessKeyPath)
        : unexpected(outcome.status, base);
    }
    return outcome.value;
  }

  // PR を閉じる操作の 503。gh が閉じられなかった。本文が理由を示さなければ、版が違う。
  function closeFailureOf(body: unknown) {
    const code = closeFailureCodeOf(body);
    if (code === undefined) throw unexpected(503, base);
    return { kind: code } as const;
  }

  return {
    async listWorkItems() {
      const response = await send(
        (options) => items.$get(undefined, options),
        timeouts.read,
      );
      return resultOf(response, { 200: (body) => body });
    },
    async listFinishedWorkItems({ limit, productId }) {
      const response = await send(
        (options) =>
          items.done.$get(
            {
              query: {
                limit: String(limit),
                ...(productId === undefined ? {} : { productId }),
              },
            },
            options,
          ),
        timeouts.read,
      );
      return resultOf(response, {
        200: (body) => body,
        400: unexpectedStatus,
      });
    },
    async getWorkItem(id) {
      const response = await send(
        (options) => items[":id"].$get({ param: { id } }, options),
        timeouts.read,
      );
      return resultOf(response, {
        200: (body) => body,
        404: noBody(undefined),
      });
    },
    async listRuns(id) {
      const response = await send(
        (options) => items[":id"].runs.$get({ param: { id } }, options),
        timeouts.read,
      );
      return resultOf(response, {
        200: (body) => body.items,
        404: noBody(undefined),
      });
    },
    async getRunSandbox(id) {
      const response = await send(
        (options) => items[":id"].sandbox.$get({ param: { id } }, options),
        timeouts.read,
      );
      return resultOf(response, {
        200: (body) => body.sandbox,
        404: noBody(undefined),
        503: noBody(undefined),
      });
    },
    async addWorkItem(input, hold) {
      const response = await send(
        (options) =>
          items.$post({ json: { ...input, source: "cli", hold } }, options),
        timeouts.write,
      );
      return resultOf(response, {
        201: (body) => ({ kind: "ok" as const, id: body.id }),
        400: invalidOf,
      });
    },
    async checkWorkItemReadiness(input) {
      // エージェントを待つので、遅い要求の時間で待つ。何も変えないので、時間切れの文に、変更の注意は添えない。
      const response = await send(
        (options) => items.readiness.$post({ json: input }, options),
        timeouts.slow,
        false,
      );
      return resultOf(response, {
        200: (body) => ({ kind: "ok" as const, readiness: body }),
        400: invalidOf,
        409: noBody({ kind: "busy" } as const),
      });
    },
    async updateWorkItem(id, input) {
      const response = await send(
        (options) =>
          items[":id"].$patch({ param: { id }, json: input }, options),
        timeouts.write,
      );
      return resultOf(response, { 204: OK, 400: invalidOf, 404: NOT_FOUND });
    },
    async moveWorkItem(id, afterId) {
      const response = await send(
        (options) =>
          items[":id"].move.$post(
            { param: { id }, json: { afterId } },
            options,
          ),
        timeouts.write,
      );
      return resultOf(response, ACTION_RULES);
    },
    // 削除と、その取り消しのルートは、409 を返さない(`server/presentation/api.ts`)。
    async deleteWorkItem(id) {
      const response = await send(
        (options) => items[":id"].$delete({ param: { id } }, options),
        timeouts.slow,
      );
      return resultOf(response, FOUND_RULES);
    },
    async restoreWorkItem(id) {
      const response = await send(
        (options) =>
          items[":id"].restore.$post({ param: { id }, json: {} }, options),
        timeouts.slow,
      );
      return resultOf(response, BODY_SENT_RULES);
    },
    async act(action, id) {
      const response = await send(
        (options) =>
          items[":id"][action].$post({ param: { id }, json: {} }, options),
        SLOW_ACTIONS.has(action) ? timeouts.slow : timeouts.write,
      );
      return resultOf(response, {
        ...ACTION_RULES,
        // サブタスクに分けたタスクのやり直しは、理由を添えて断られる。ほかの 409 は、理由を読まない。
        409: tolerant((body) =>
          isSplitNotRetryable(body)
            ? ({ kind: "conflict", reason: "split_not_retryable" } as const)
            : ({ kind: "conflict" } as const),
        ),
      });
    },
    async closeAndRetry(id, reason, prNumber) {
      const response = await send(
        (options) =>
          items[":id"]["close-and-retry"].$post(
            { param: { id }, json: { reason, prNumber } },
            options,
          ),
        timeouts.slow,
      );
      return resultOf(response, {
        204: OK,
        400: unexpectedStatus,
        404: NOT_FOUND,
        409: conflictBy(closeAndRetryConflictOf),
        503: closeFailureOf,
      });
    },
    async closeAndCancel(id, reason, prNumber) {
      const response = await send(
        (options) =>
          items[":id"]["close-and-cancel"].$post(
            { param: { id }, json: { reason, prNumber } },
            options,
          ),
        timeouts.slow,
      );
      return resultOf(response, {
        204: OK,
        400: unexpectedStatus,
        404: NOT_FOUND,
        409: conflictBy(closeAndCancelConflictOf),
        503: closeFailureOf,
      });
    },
    async confirm(id, runId) {
      const response = await send(
        (options) =>
          items[":id"].confirm.$post(
            { param: { id }, json: { runId } },
            options,
          ),
        timeouts.write,
      );
      return resultOf(response, {
        204: OK,
        400: unexpectedStatus,
        404: NOT_FOUND,
        409: conflictBy(confirmConflictOf),
      });
    },
    async requestReviewPost(id, runId) {
      const response = await send(
        (options) =>
          items[":id"]["review-post"].$post(
            { param: { id }, json: { runId } },
            options,
          ),
        timeouts.write,
      );
      return resultOf(response, {
        204: OK,
        400: unexpectedStatus,
        404: NOT_FOUND,
        409: conflictBy(reviewPostConflictOf),
        503: (body) => {
          if (!isReviewPostReadFailed(body)) throw unexpected(503, base);
          return { kind: "read_failed" } as const;
        },
      });
    },
    async requestRereview(id) {
      const response = await send(
        (options) =>
          items[":id"].rereview.$post({ param: { id }, json: {} }, options),
        // サーバーが、GitHub に2回まで問い合わせてから答える。
        timeouts.slow,
      );
      return resultOf(response, {
        204: OK,
        400: unexpectedStatus,
        404: NOT_FOUND,
        409: conflictBy(rereviewConflictOf),
        503: (body) => {
          if (!isReviewPostReadFailed(body)) throw unexpected(503, base);
          return { kind: "read_failed" } as const;
        },
      });
    },
    async requestAudit(id) {
      const response = await send(
        (options) =>
          items[":id"].audit.$post({ param: { id }, json: {} }, options),
        timeouts.write,
      );
      return resultOf(response, {
        201: (body) => ({
          kind: "ok" as const,
          id: body.id,
          number: body.number,
        }),
        400: unexpectedStatus,
        404: NOT_FOUND,
        409: conflictBy(auditRequestConflictOf),
      });
    },
    async continueWorkItem(id, inputRequestId, note) {
      const response = await send(
        (options) =>
          items[":id"].continue.$post(
            { param: { id }, json: { inputRequestId, note } },
            options,
          ),
        timeouts.write,
      );
      return resultOf(response, {
        204: OK,
        400: invalidOf,
        404: NOT_FOUND,
        409: conflictBy(continueConflictOf),
      });
    },
    async completeNoChange(id, inputRequestId, closeIssue) {
      const response = await send(
        (options) =>
          items[":id"]["complete-no-change"].$post(
            { param: { id }, json: { inputRequestId, closeIssue } },
            options,
          ),
        timeouts.write,
      );
      return resultOf(response, {
        204: OK,
        400: unexpectedStatus,
        404: NOT_FOUND,
        409: conflictBy(completeNoChangeConflictOf),
      });
    },
    async decideLeftoverIssue(id, action) {
      const response = await send(
        (options) =>
          items[":id"]["leftover-issue"].$post(
            { param: { id }, json: { action } },
            options,
          ),
        timeouts.write,
      );
      return resultOf(response, {
        204: OK,
        400: unexpectedStatus,
        404: NOT_FOUND,
        409: conflictBy(leftoverIssueConflictOf),
      });
    },
    async requestChanges(id, content) {
      const response = await send(
        (options) =>
          items[":id"]["change-request"].$post(
            { param: { id }, json: { content } },
            options,
          ),
        timeouts.write,
      );
      return resultOf(response, {
        204: OK,
        400: invalidOf,
        404: NOT_FOUND,
        409: conflictBy(requestConflictReasonOf),
      });
    },
    async resolveConflict(id) {
      const response = await send(
        (options) =>
          items[":id"]["conflict-resolution"].$post(
            { param: { id }, json: {} },
            options,
          ),
        timeouts.write,
      );
      return resultOf(response, {
        204: OK,
        400: unexpectedStatus,
        404: NOT_FOUND,
        409: conflictBy(resolutionConflictReasonOf),
      });
    },
    async acknowledgeIssueChanges(id, latestAt) {
      const response = await send(
        (options) =>
          items[":id"]["issue-changes"].ack.$post(
            { param: { id }, json: { latestAt } },
            options,
          ),
        timeouts.write,
      );
      return resultOf(response, BODY_SENT_RULES);
    },
    async withdrawChangeRequest(id) {
      const response = await send(
        (options) =>
          items[":id"]["change-request"].$delete({ param: { id } }, options),
        timeouts.write,
      );
      return resultOf(response, {
        204: OK,
        404: NOT_FOUND,
        409: (body) => ({ kind: "conflict" as const, reason: body.reason }),
      });
    },
    async listProducts() {
      const response = await send(
        (options) => api.products.$get(undefined, options),
        timeouts.read,
      );
      return resultOf(response, { 200: (body) => body.items });
    },
    async getFactory() {
      const response = await send(
        (options) => api.factory.$get(undefined, options),
        timeouts.read,
      );
      return resultOf(response, { 200: (body) => body });
    },
    async getMetrics({ since, until }) {
      const response = await send(
        (options) =>
          api.metrics.$get(
            {
              query: {
                ...(since === undefined ? {} : { since }),
                ...(until === undefined ? {} : { until }),
              },
            },
            options,
          ),
        timeouts.read,
      );
      return resultOf(response, {
        200: (body) => body,
        400: unexpectedStatus,
      });
    },
    async getMetricsSeries({ since, until, by }) {
      const response = await send(
        (options) =>
          api.metrics.series.$get(
            { query: { since, by, ...(until === undefined ? {} : { until }) } },
            options,
          ),
        timeouts.read,
      );
      return resultOf(response, {
        200: (body) => ({ kind: "ok" as const, series: body }),
        400: invalidOf,
      });
    },
    async getRepeatedFailures({ since, until, claudeCodeVersion }) {
      const response = await send(
        (options) =>
          api["repeated-failures"].$get(
            {
              query: {
                ...(since === undefined ? {} : { since }),
                ...(until === undefined ? {} : { until }),
                ...(claudeCodeVersion === undefined
                  ? {}
                  : { claudeCodeVersion }),
              },
            },
            options,
          ),
        timeouts.read,
      );
      return resultOf(response, {
        200: (body) => ({ kind: "ok" as const, report: body }),
        400: invalidOf,
      });
    },
    async listLeftoverIssues() {
      const response = await send(
        (options) => items["leftover-issues"].$get({}, options),
        timeouts.read,
      );
      return resultOf(response, { 200: (body) => body.items });
    },
    async getAuditProposals({ since, until }) {
      const response = await send(
        (options) =>
          api["audit-proposals"].$get(
            {
              query: {
                ...(since === undefined ? {} : { since }),
                ...(until === undefined ? {} : { until }),
              },
            },
            options,
          ),
        timeouts.read,
      );
      return resultOf(response, {
        200: (body) => body,
        400: unexpectedStatus,
      });
    },
    async setAuditProposalTreatment(number, treatment) {
      const response = await send(
        (options) =>
          api["audit-proposals"][":number"].$patch(
            {
              param: { number: String(number) },
              json: { treatment, source: "cli" },
            },
            options,
          ),
        timeouts.write,
      );
      return resultOf(response, {
        200: (body) => ({
          kind: "ok" as const,
          workItem: body.workItem,
        }),
        204: noBody({ kind: "ok", workItem: undefined } as const),
        400: invalidOf,
        404: NOT_FOUND,
      });
    },
    async listSettingChanges({ since, until, limit }) {
      const response = await send(
        (options) =>
          api["setting-changes"].$get(
            {
              query: {
                limit: String(limit),
                ...(since === undefined ? {} : { since }),
                ...(until === undefined ? {} : { until }),
              },
            },
            options,
          ),
        timeouts.read,
      );
      return resultOf(response, {
        200: (body) => body,
        400: unexpectedStatus,
      });
    },
    async setAutoRun(on) {
      const response = await send(
        (options) =>
          api.factory.settings.$patch({ json: { autoRun: on } }, options),
        timeouts.write,
      );
      await resultOf(response, {
        204: noBody(undefined),
        400: unexpectedStatus,
      });
    },
    async readGithubNow() {
      const response = await send(
        (options) => api["github-intake"].$post({ json: {} }, options),
        timeouts.write,
      );
      return resultOf(response, {
        200: (body) => body,
        400: unexpectedStatus,
      });
    },
    async createSignInCode() {
      const response = await send(
        (options) => api["sign-in"].codes.$post({ json: {} }, options),
        timeouts.write,
      );
      return resultOf(response, {
        201: (body) => body.code,
        400: unexpectedStatus,
      });
    },
  };
}
