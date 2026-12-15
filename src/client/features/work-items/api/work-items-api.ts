import { hc, type InferRequestType, type InferResponseType } from "hono/client";

import { readFieldErrors, toActionResult } from "@/client/lib/api-result";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import {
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
  type GateRedoConflict,
  gateRedoConflictOf,
  isReviewPostReadFailed,
  type RequestConflictReason,
  requestConflictReasonOf,
  type ResolutionConflictReason,
  resolutionConflictReasonOf,
  type ReviewPostConflict,
  reviewPostConflictOf,
} from "@/shared/action-conflict-text";
import type {
  ApiFieldError,
  CloseReason,
  FinishedList,
  PauseReason,
  RepositorySetup,
  Run,
  RunPhase,
  RunResult,
  StartBlocker,
  WorkItemDetail,
  WorkItemKind,
  WorkItemList,
  WorkItemReadiness,
  WorkItemRunSummary,
  WorkItemStatus,
  WorkItemSummary,
  WorkLog,
  WorkLogEntry,
} from "@/shared/api-types";
import { byDocument, type GateDocument } from "@/shared/gate-document-text";
import type { PostMergeProblemText } from "@/shared/post-merge-text";

// 応答の型は、`afkctl` と同じ `shared/api-types` から導く。この機能の部品が、ここから読めるようにする。
export type {
  ApiFieldError,
  CloseReason,
  PauseReason,
  RepositorySetup,
  Run,
  RunPhase,
  RunResult,
  StartBlocker,
  WorkItemDetail,
  WorkItemKind,
  WorkItemList,
  WorkItemReadiness,
  WorkItemRunSummary,
  WorkItemStatus,
  WorkItemSummary,
  WorkLog,
  WorkLogEntry,
};

/** 終わった項目の一覧の1回分。`hasMore` は、続きの項目があるか。 */
export type FinishedWorkItemPage = FinishedList;

// 同じオリジンの API を呼ぶ。`/api/work-items` のような、オリジンからのパスになる。
const workItems = hc<AppType>("/").api["work-items"];
const repositorySetups = hc<AppType>("/").api["repository-setups"];

/** 追加の API に送る本文。 */
export type AddWorkItemBody = InferRequestType<typeof workItems.$post>["json"];

/**
 * 作業項目を1件読む。
 *
 * @param id 作業項目の ID。URL から来た値で、UUID の形とは限らない。
 * @returns 作業項目。ない ID なら undefined。
 * @throws 通信に失敗したときと、200 と 404 以外の応答のとき。
 */
export async function fetchWorkItem(
  id: string,
): Promise<WorkItemDetail | undefined> {
  // hono/client は値をそのまま URL に入れる。ルーターが復号した `..%2F` などが、別の API のパスにならないよう符号化する。
  const response = await sendRequest(() =>
    workItems[":id"].$get({ param: { id: encodeURIComponent(id) } }),
  );
  // RPC の型には 200 と 404 しかないが、500 も届きうる。絞り込む前に数値として取っておく。
  const status: number = response.status;
  if (response.status === 200) return response.json();
  if (response.status === 404) return undefined;
  throw new RequestFailure(`Failed to load the work item: ${status}`);
}

/**
 * 作業項目の実行を、新しい順に読む。
 *
 * @param id 作業項目の ID。URL から来た値で、UUID の形とは限らない。
 * @returns 実行の記録。ない ID なら undefined。
 * @throws 通信に失敗したときと、200 と 404 以外の応答のとき。
 */
export async function fetchRuns(
  id: string,
): Promise<readonly Run[] | undefined> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await sendRequest(() =>
    workItems[":id"].runs.$get({ param: { id: encodeURIComponent(id) } }),
  );
  // RPC の型には 200 と 404 しかないが、500 も届きうる。絞り込む前に数値として取っておく。
  const status: number = response.status;
  if (response.status === 200) return (await response.json()).items;
  if (response.status === 404) return undefined;
  throw new RequestFailure(`Failed to load the runs: ${status}`);
}

/**
 * 実行の作業ログを読む。
 *
 * @param id 作業項目の ID。URL から来た値で、UUID の形とは限らない。
 * @param runId 実行の ID。URL から来た値で、UUID の形とは限らない。
 * @returns 作業ログ。項目か実行がない ID なら undefined。
 * @throws 通信に失敗したときと、200 と 404 以外の応答のとき。
 */
export async function fetchRunLog(
  id: string,
  runId: string,
): Promise<WorkLog | undefined> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await sendRequest(() =>
    workItems[":id"].runs[":runId"].log.$get({
      param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
    }),
  );
  // RPC の型には 200 と 404 しかないが、500 も届きうる。絞り込む前に数値として取っておく。
  const status: number = response.status;
  if (response.status === 200) return response.json();
  if (response.status === 404) return undefined;
  throw new RequestFailure(`Failed to load the work log: ${status}`);
}

/** CI のファイルの変更で止めた実行の、触れた CI のファイルの一覧。`head` は止めたコミット。 */
export type CiFileList = InferResponseType<
  (typeof workItems)[":id"]["runs"][":runId"]["ci-files"]["$get"],
  200
>;

/** 一覧の1つのファイル。 */
export type CiFileEntry = CiFileList["files"][number];

/**
 * CI のファイルの変更で止めた実行の、触れた CI のファイルの一覧を読む。
 *
 * @param id 作業項目の ID。
 * @param runId 実行の ID。
 * @returns 一覧。止めた実行でなくなった(409)か、なくなった(404)ときは undefined。
 * @throws 通信に失敗したときと、ほかの応答のとき。
 */
export async function fetchCiFiles(
  id: string,
  runId: string,
): Promise<CiFileList | undefined> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await workItems[":id"].runs[":runId"]["ci-files"].$get({
    param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
  });
  const status: number = response.status;
  if (response.status === 200) return response.json();
  if (status === 404 || status === 409) return undefined;
  throw new Error(`Failed to load the CI files: ${status}`);
}

/**
 * 「承認して進める」と「この設計で進める」の結果。
 *
 * `stale` は、画面が見せたもの(コミットか設計の指紋)が今と違うか、もう許せない(409)こと。
 */
export type ApprovalResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "stale" | "not_found" | "network" | "server";
    };

/**
 * CI のファイルの変更で止めた実行の、push を承認する。承認したら、ファクトリーが再開する。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @param runId 実行の ID。
 * @param head 画面が見せた、止めたコミット。
 * @returns 成功か、失敗の理由。
 */
export async function approvePush(
  id: string,
  runId: string,
  head: string,
): Promise<ApprovalResult> {
  const response = await workItems[":id"].runs[":runId"]["push-approval"]
    .$post({
      param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
      json: { head },
    })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 200) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 409) return { ok: false, reason: "stale" };
  // 本文の形の誤り(400)と、RPC の型にない状態(500 など)も届きうる。
  return { ok: false, reason: "server" };
}

/**
 * 要件か設計の門で止めた実行の、文書を承認する。承認したら、ファクトリーが再開する。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param document 承認する文書。
 * @param id 作業項目の ID。
 * @param runId 実行の ID。
 * @param digest 画面が見せた文書の指紋。
 * @returns 成功か、失敗の理由。
 */
export async function approveGateDocument(
  document: GateDocument,
  id: string,
  runId: string,
  digest: string,
): Promise<ApprovalResult> {
  const run = workItems[":id"].runs[":runId"];
  const route = byDocument(document, {
    requirements: () => run["requirements-approval"],
    design: () => run["design-approval"],
  });
  const response = await route
    .$post({
      param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
      json: { digest },
    })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 200) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 409) return { ok: false, reason: "stale" };
  // 本文の形の誤り(400)と、RPC の型にない状態(500 など)も届きうる。
  return { ok: false, reason: "server" };
}

/**
 * 要件か設計のやり直しを頼んだ結果。
 *
 * `invalid` は注文が決まりに合わないこと(400)、`stale` は画面が見せた文書が今と違うか、もうやり直せない(409)こと。
 * `worktree_missing` は作業のフォルダがないこと、`unaffordable` は今の設定の上限が、もう1つの文書を書くには低いこと(どちらも 409)。
 * `not_found` は項目か実行がないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type RedoGateResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly ApiFieldError[];
    }
  | {
      readonly ok: false;
      readonly reason: GateRedoConflict | "not_found" | "network" | "server";
    };

/**
 * 要件か設計の門で止めた実行の、文書を、注文を添えて書き直させる。書き直しの実行は、実行の枠が空いたときに、ファクトリーが始める。
 *
 * 失敗しても例外は投げず、理由を返す。入力を残したまま、理由を出すため。
 *
 * @param document やり直す文書。
 * @param id 作業項目の ID。
 * @param runId 実行の ID。
 * @param digest 画面が見せた文書の指紋。今の文書と違えば、サーバーは何も変えない。
 * @param note 人の注文。
 * @returns 成功か、失敗の理由。
 */
export async function redoGateDocument(
  document: GateDocument,
  id: string,
  runId: string,
  digest: string,
  note: string,
): Promise<RedoGateResult> {
  const run = workItems[":id"].runs[":runId"];
  const route = byDocument(document, {
    requirements: () => run["requirements-redo"],
    design: () => run["design-redo"],
  });
  const response = await route
    .$post({
      param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
      json: { digest, note },
    })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  // RPC の型にない状態(500 など)も届きうる。数値として比べる。
  const status: number = response.status;
  if (status === 200) return { ok: true };
  if (status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 400) return readFieldErrors(response);
  if (status === 409) {
    // 本文が読めなければ、見せた文書が古いときと同じに扱う。画面を読み直す。
    const payload = await response.json().catch(() => undefined);
    return { ok: false, reason: gateRedoConflictOf(payload) };
  }
  return { ok: false, reason: "server" };
}

/** CI のファイルの変更で止めた実行の、1つのファイルの着手のときと止めたときの中身。ない側は null。 */
type CiFileContent = InferResponseType<
  (typeof workItems)[":id"]["runs"][":runId"]["ci-files"]["content"]["$get"],
  200
>;

/**
 * 中身を読んだ答え。
 *
 * `too_large` は大きすぎて読まなかった(413)こと、`stale` は止めた実行でなくなったか、画面が見せたコミットが替わった(404、409)こと。
 */
export type CiFileContentAnswer =
  | CiFileContent
  | { readonly kind: "too_large" }
  | { readonly kind: "stale" }
  | { readonly kind: "failed"; readonly reason: "network" | "server" };

/**
 * CI のファイルの変更で止めた実行の、1つのファイルの中身を読む。
 *
 * 失敗しても例外は投げず、答えの種類で返す。
 *
 * @param id 作業項目の ID。
 * @param runId 実行の ID。
 * @param path 一覧のファイルのパス。
 * @param head 画面が見せた、止めたコミット。
 * @returns 中身か、読めなかった理由。
 */
export async function fetchCiFileContent(
  id: string,
  runId: string,
  path: string,
  head: string,
): Promise<CiFileContentAnswer> {
  const response = await workItems[":id"].runs[":runId"]["ci-files"].content
    .$get({
      param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
      query: { path, head },
    })
    .catch(() => undefined);
  if (response === undefined) return { kind: "failed", reason: "network" };
  const status: number = response.status;
  if (response.status === 200) {
    // 本文が途中で切れたときも、例外は投げずに通信の失敗として返す。
    return response.json().catch((): CiFileContentAnswer => ({
      kind: "failed",
      reason: "network",
    }));
  }
  if (status === 413) return { kind: "too_large" };
  if (status === 404 || status === 409) return { kind: "stale" };
  // 一覧にないパス(400)と、RPC の型にない状態(500 など)。
  return { kind: "failed", reason: "server" };
}

/**
 * 追加の結果。
 *
 * `network` は通信そのものの失敗、`server` は 400 以外の失敗の応答(500 など)を表す。
 */
export type AddWorkItemResult =
  | { readonly ok: true; readonly id: string }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly ApiFieldError[];
    }
  | { readonly ok: false; readonly reason: "network" | "server" };

/**
 * 作業項目を追加する。
 *
 * 失敗しても例外は投げず、理由を返す。ダイアログが、入力を残したまま理由を出すため。
 *
 * @param body 送る本文。
 * @returns 追加した項目の ID か、失敗の理由。
 */
export async function addWorkItem(
  body: AddWorkItemBody,
): Promise<AddWorkItemResult> {
  // fetch が投げるのは、通信そのものが失敗したときだけである。
  const response = await workItems.$post({ json: body }).catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 201) {
    // 本文が JSON として読めないときも、`server` にする。
    const payload = await response.json().catch(() => undefined);
    if (payload === undefined) return { ok: false, reason: "server" };
    return { ok: true, id: payload.id };
  }
  if (response.status === 400) {
    // 201 と同じく、JSON として読めなければ `server` にする。
    const payload = await response.json().catch(() => undefined);
    if (payload === undefined) return { ok: false, reason: "server" };
    return { ok: false, reason: "invalid", errors: payload.errors };
  }
  // RPC の型には 201 と 400 しかないが、500、403、415、413 も届きうる。
  return { ok: false, reason: "server" };
}

/**
 * 足す前の確かめの結果。
 *
 * `invalid` は入力が追加と同じ決まりに合わないこと(400)、`busy` はほかの確かめが動いていること(409)。
 * `network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type ReadinessCheckResult =
  | { readonly ok: true; readonly readiness: WorkItemReadiness }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly ApiFieldError[];
    }
  | { readonly ok: false; readonly reason: "busy" | "network" | "server" };

/**
 * 作業項目を足す前に、エージェントが人に質問せずに最後まで進められるかを確かめる。何も足さない。
 *
 * エージェントを1回起こすので、答えまで時間がかかる(サーバーは 90 秒で止める)。
 * 失敗しても例外は投げず、理由を返す。ダイアログが、入力を残したまま理由を出すため。
 * `signal` が出たら、通信を切る。サーバーは、切れたことを知って、エージェントを止める。切れた結果は、呼んだ側が捨てる。
 *
 * @param body 追加と同じ本文。
 * @param signal 確かめをやめる合図。
 * @returns 足りないものの一覧か、失敗の理由。
 */
export async function checkWorkItemReadiness(
  body: AddWorkItemBody,
  signal: AbortSignal,
): Promise<ReadinessCheckResult> {
  const response = await workItems.readiness
    .$post({ json: body }, { init: { signal } })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  // RPC の型には 200、400、409 しかないが、500、403、415、413 も届きうる。
  if (response.status === 200) {
    // 本文が JSON として読めないときも、`server` にする。
    const payload = await response.json().catch(() => undefined);
    if (payload === undefined) return { ok: false, reason: "server" };
    return { ok: true, readiness: payload };
  }
  if (response.status === 400) {
    const payload = await response.json().catch(() => undefined);
    if (payload === undefined) return { ok: false, reason: "server" };
    return { ok: false, reason: "invalid", errors: payload.errors };
  }
  if (response.status === 409) return { ok: false, reason: "busy" };
  return { ok: false, reason: "server" };
}

/** 更新の API に送る本文。送った項目だけを変える。 */
export type UpdateWorkItemBody = InferRequestType<
  (typeof workItems)[":id"]["$patch"]
>["json"];

/**
 * 更新の結果。
 *
 * `not_found` は項目がないこと、`network` は通信そのものの失敗、`server` は 400 と 404 以外の失敗の応答を表す。
 */
export type UpdateWorkItemResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly ApiFieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * 作業項目の値を変える。送った項目だけを変える。
 *
 * 失敗しても例外は投げず、理由を返す。編集のフォームが、入力を残したまま理由を出すため。
 *
 * @param id 作業項目の ID。
 * @param body 変える項目。
 * @returns 成功か、失敗の理由。
 */
export async function updateWorkItem(
  id: string,
  body: UpdateWorkItemBody,
): Promise<UpdateWorkItemResult> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await workItems[":id"]
    .$patch({ param: { id: encodeURIComponent(id) }, json: body })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 400) {
    // JSON として読めなければ `server` にする。
    const payload = await response.json().catch(() => undefined);
    if (payload === undefined) return { ok: false, reason: "server" };
    return { ok: false, reason: "invalid", errors: payload.errors };
  }
  // RPC の型には 204、400、404 しかないが、500、403、415、413 も届きうる。
  return { ok: false, reason: "server" };
}

/**
 * 削除と、その取り消しの結果。
 *
 * `not_found` は項目がないこと、`network` は通信そのものの失敗、`server` は 204 と 404 以外の応答を表す。
 */
export type DeletionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

// 本文を読まない応答を、結果に直す。通信に失敗したときは undefined を受け取る。
function toDeletionResult(
  response: { readonly status: number } | undefined,
): DeletionResult {
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  // RPC の型には 204 と 404 しかないが、500、403、415 も届きうる。
  return { ok: false, reason: "server" };
}

/**
 * 作業項目に削除の印を付ける。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @returns 成功か、失敗の理由。
 */
export async function deleteWorkItem(id: string): Promise<DeletionResult> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await workItems[":id"]
    .$delete({ param: { id: encodeURIComponent(id) } })
    .catch(() => undefined);
  return toDeletionResult(response);
}

/**
 * 作業項目の削除の印を外す。印のない項目でも成功を返す。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @returns 成功か、失敗の理由。`not_found` は、項目を完全に消してあること。
 */
export async function restoreWorkItem(id: string): Promise<DeletionResult> {
  // requestGuard が POST に JSON の Content-Type を求めるので、空のオブジェクトを本文にする。
  const response = await workItems[":id"].restore
    .$post({ param: { id: encodeURIComponent(id) }, json: {} })
    .catch(() => undefined);
  return toDeletionResult(response);
}

/**
 * 状態を変える操作(一時停止、再開、中止、中止を元に戻す、やり直す)が失敗した理由。
 *
 * `not_found` は項目がないこと、`conflict` は今の状態ではできないこと(409)を表す。
 * `network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type ItemActionFailure = "not_found" | "conflict" | "network" | "server";

/** 状態を変える操作の結果。 */
export type ItemActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: ItemActionFailure };

// 409 を `conflict` に、ほかを本文を読まない操作の結果に直す。通信に失敗したときは undefined を受け取る。
function toItemActionResult(
  response: { readonly status: number } | undefined,
): ItemActionResult {
  if (response?.status === 409) return { ok: false, reason: "conflict" };
  return toActionResult(response);
}

// 以下の操作は、requestGuard が POST に JSON の Content-Type を求めるので、どれも空のオブジェクトを本文にする。
// `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。

/**
 * 待機中の作業項目を保留にする。保留の項目は、ファクトリーが着手しない。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @returns 成功か、失敗の理由。
 */
export async function holdWorkItem(id: string): Promise<ItemActionResult> {
  const response = await workItems[":id"].hold
    .$post({ param: { id: encodeURIComponent(id) }, json: {} })
    .catch(() => undefined);
  return toItemActionResult(response);
}

/**
 * 保留の作業項目を、待機中に戻す。並びは、保留にする前の位置のまま。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @returns 成功か、失敗の理由。
 */
export async function releaseWorkItem(id: string): Promise<ItemActionResult> {
  const response = await workItems[":id"].release
    .$post({ param: { id: encodeURIComponent(id) }, json: {} })
    .catch(() => undefined);
  return toItemActionResult(response);
}

/**
 * 進行中の作業項目を一時停止にする。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @returns 成功か、失敗の理由。
 */
export async function pauseWorkItem(id: string): Promise<ItemActionResult> {
  const response = await workItems[":id"].pause
    .$post({ param: { id: encodeURIComponent(id) }, json: {} })
    .catch(() => undefined);
  return toItemActionResult(response);
}

/**
 * 一時停止の作業項目の再開を頼む。ファクトリーが、枠が空いたときに再開する。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @returns 成功か、失敗の理由。
 */
export async function resumeWorkItem(id: string): Promise<ItemActionResult> {
  const response = await workItems[":id"].resume
    .$post({ param: { id: encodeURIComponent(id) }, json: {} })
    .catch(() => undefined);
  return toItemActionResult(response);
}

/**
 * 進行中、一時停止、失敗の作業項目を中止する。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @returns 成功か、失敗の理由。
 */
export async function cancelWorkItem(id: string): Promise<ItemActionResult> {
  const response = await workItems[":id"].cancel
    .$post({ param: { id: encodeURIComponent(id) }, json: {} })
    .catch(() => undefined);
  return toItemActionResult(response);
}

/**
 * 中止した作業項目を、中止の前の状態に戻す。進行中か一時停止からの中止は一時停止に、失敗からの中止は失敗に戻る。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @returns 成功か、失敗の理由。`conflict` は、もう戻せないこと(PR を閉じての中止、片付けた後など)。
 */
export async function uncancelWorkItem(id: string): Promise<ItemActionResult> {
  const response = await workItems[":id"].uncancel
    .$post({ param: { id: encodeURIComponent(id) }, json: {} })
    .catch(() => undefined);
  return toItemActionResult(response);
}

/**
 * 失敗か中止の作業項目を、待機中に戻す。並び順は変えない。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @returns 成功か、失敗の理由。
 */
export async function retryWorkItem(id: string): Promise<ItemActionResult> {
  const response = await workItems[":id"].retry
    .$post({ param: { id: encodeURIComponent(id) }, json: {} })
    .catch(() => undefined);
  return toItemActionResult(response);
}

/**
 * 修正依頼を出した結果。
 *
 * `invalid` は内容が決まりに合わないこと(400)、`conflict` は今の状態では出せないこと(409)。
 * `conflict` の `reason` は、サーバーが返した理由。知らない理由(新しいサーバーが足したもの)は undefined。
 * `not_found` は項目がないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type RequestChangesResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly ApiFieldError[];
    }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly conflict: RequestConflictReason | undefined;
    }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * 確認待ちの作業項目に、修正依頼を出す。依頼は、実行の枠が空いたときに、ファクトリーが始める。
 *
 * 失敗しても例外は投げず、理由を返す。ダイアログが、入力を残したまま理由を出すため。
 *
 * @param id 作業項目の ID。
 * @param content 依頼の内容。
 * @returns 成功か、失敗の理由。
 */
export async function requestChanges(
  id: string,
  content: string,
): Promise<RequestChangesResult> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await workItems[":id"]["change-request"]
    .$post({ param: { id: encodeURIComponent(id) }, json: { content } })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  // RPC の型にない状態(500、403、415 など)も届きうる。数値として比べる。
  const status: number = response.status;
  if (status === 204) return { ok: true };
  if (status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 400) return readFieldErrors(response);
  if (response.status === 409) {
    // JSON として読めなければ `server` にする。
    const payload = await response.json().catch(() => undefined);
    if (payload === undefined) return { ok: false, reason: "server" };
    return {
      ok: false,
      reason: "conflict",
      // 本文が JSON として読めても、`null` のようにオブジェクトでないことがある。
      conflict: requestConflictReasonOf(payload),
    };
  }
  return { ok: false, reason: "server" };
}

/**
 * 衝突の解消を頼んだ結果。
 *
 * `conflict` は今の状態では頼めないこと(409)で、`conflict` の値は、サーバーが返した理由。知らない理由(新しいサーバーが足したもの)は undefined。
 * `not_found` は項目がないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type RequestConflictResolutionResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly conflict: ResolutionConflictReason | undefined;
    }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * 確認待ちの作業項目の PR の、既定のブランチとの衝突を解消する依頼を並べる。依頼は、実行の枠が空いたときに、ファクトリーが始める。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @returns 成功か、失敗の理由。
 */
export async function requestConflictResolution(
  id: string,
): Promise<RequestConflictResolutionResult> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await workItems[":id"]["conflict-resolution"]
    .$post({ param: { id: encodeURIComponent(id) }, json: {} })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  // RPC の型にない状態(500、403、415 など)も届きうる。数値として比べる。
  const status: number = response.status;
  if (status === 204) return { ok: true };
  if (status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 409) {
    // JSON として読めなければ `server` にする。
    const payload = await response.json().catch(() => undefined);
    if (payload === undefined) return { ok: false, reason: "server" };
    return {
      ok: false,
      reason: "conflict",
      conflict: resolutionConflictReasonOf(payload),
    };
  }
  return { ok: false, reason: "server" };
}

/**
 * PR を閉じてやり直した結果と、PR を閉じて中止にした結果。違いは、断られ方(`Conflict`)だけである。
 *
 * `conflict` は今の状態ではできないこと(409)で、断られ方を持つ。
 * `close_failed` は、gh が終わりを返し、PR を閉じさせなかったこと(503)で、何も変わっていない。
 * `close_unconfirmed` は、gh が終わりを返さなかったこと(503)で、PR が閉じたかは分からない。
 * `not_found` は項目がないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
type ClosePullRequestResult<Conflict> =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly conflict: Conflict;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "close_failed"
        | "close_unconfirmed"
        | "not_found"
        | "network"
        | "server";
    };

/** PR を閉じてやり直した結果。断られ方は `CloseAndRetryConflict`。 */
export type CloseAndRetryResult = ClosePullRequestResult<CloseAndRetryConflict>;

/** PR を閉じて中止にした結果。断られ方は `CloseAndCancelConflict`。 */
export type CloseAndCancelResult =
  ClosePullRequestResult<CloseAndCancelConflict>;

// PR を閉じる操作の応答を、結果に読む。409 の断られ方は、操作ごとの読み方(`readConflict`)で読む。
async function closeResultOf<Conflict>(
  response: {
    readonly status: number;
    readonly json: () => Promise<unknown>;
  },
  readConflict: (payload: unknown) => Conflict,
): Promise<ClosePullRequestResult<Conflict>> {
  // RPC の型にない状態(500、403、415 など)も届きうる。数値として比べる。
  const status: number = response.status;
  if (status === 204) return { ok: true };
  if (status === 404) return { ok: false, reason: "not_found" };
  if (status === 503) {
    // 本文を読めないときは、何が起きたか分からない。閉じていないとは言わず、サーバーの失敗にする。
    const payload = await response.json().catch(() => undefined);
    const code = closeFailureCodeOf(payload);
    return { ok: false, reason: code ?? "server" };
  }
  if (status === 409) {
    // JSON として読めなければ、閉じる前に断られたものとして扱う。読み直すので、今の状態が出る。
    const payload = await response.json().catch(() => undefined);
    return {
      ok: false,
      reason: "conflict",
      conflict: readConflict(payload),
    };
  }
  return { ok: false, reason: "server" };
}

/**
 * 確認待ちの作業項目の PR を閉じ、最初からやり直す。
 *
 * 失敗しても例外は投げず、理由を返す。ダイアログが、選んだ理由を残したまま、エラーを出すため。
 *
 * @param id 作業項目の ID。
 * @param reason PR を閉じた理由。
 * @param prNumber 人が確かめた PR の番号。ダイアログが開いたときに見せた番号である。今の PR と違えば、サーバーは何も閉じない。
 * @returns 成功か、失敗の理由。
 */
export async function closeAndRetryWorkItem(
  id: string,
  reason: CloseReason,
  prNumber: number,
): Promise<CloseAndRetryResult> {
  const response = await workItems[":id"]["close-and-retry"]
    .$post({
      param: { id: encodeURIComponent(id) },
      json: { reason, prNumber },
    })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  return closeResultOf(response, closeAndRetryConflictOf);
}

/**
 * 確認待ちの作業項目の PR を閉じ、項目を中止にする。
 *
 * 失敗しても例外は投げず、理由を返す。ダイアログが、選んだ理由を残したまま、エラーを出すため。
 *
 * @param id 作業項目の ID。
 * @param reason PR を閉じた理由。
 * @param prNumber 人が確かめた PR の番号。ダイアログが開いたときに見せた番号である。今の PR と違えば、サーバーは何も閉じない。
 * @returns 成功か、失敗の理由。
 */
export async function closeAndCancelWorkItem(
  id: string,
  reason: CloseReason,
  prNumber: number,
): Promise<CloseAndCancelResult> {
  const response = await workItems[":id"]["close-and-cancel"]
    .$post({
      param: { id: encodeURIComponent(id) },
      json: { reason, prNumber },
    })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  return closeResultOf(response, closeAndCancelConflictOf);
}

/**
 * 調査の結果を完了にした結果。
 *
 * `conflict` は今の状態ではできないこと(409)で、断られ方(`ConfirmConflict`)を持つ。
 * `not_found` は項目がないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type ConfirmResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly conflict: ConfirmConflict;
    }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * 確認待ちの調査を、完了にする。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @param runId 人が結果を読んだ実行の ID。項目の今の結果と違えば、サーバーは何も変えない。
 * @returns 成功か、失敗の理由。
 */
export async function confirmWorkItem(
  id: string,
  runId: string,
): Promise<ConfirmResult> {
  const response = await workItems[":id"].confirm
    .$post({ param: { id: encodeURIComponent(id) }, json: { runId } })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  // RPC の型にない状態(500、403、415 など)も届きうる。数値として比べる。
  const status: number = response.status;
  if (status === 204) return { ok: true };
  if (status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 409) {
    // JSON として読めなければ、今の状態ではできなかったものとして扱う。読み直すので、今の状態が出る。
    const payload = await response.json().catch(() => undefined);
    return {
      ok: false,
      reason: "conflict",
      conflict: confirmConflictOf(payload),
    };
  }
  return { ok: false, reason: "server" };
}

/**
 * 投稿していないレビューを、あとから GitHub に投稿するよう頼んだ結果。
 *
 * `conflict` は今の状態では頼めないこと(409)で、`conflict` の値は、サーバーが返した理由。
 * `read_failed` は、GitHub で PR を読めなかったこと(503)で、何も変わっていない。
 * `not_found` は項目がないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type RequestReviewPostResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly conflict: ReviewPostConflict;
    }
  | {
      readonly ok: false;
      readonly reason: "not_found" | "read_failed" | "network" | "server";
    };

/**
 * 投稿していないレビューを、あとから GitHub に投稿するよう頼む。書くのは、サーバーの見張りである。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @param runId 人が読んだ結果の実行の ID。項目の今の結果と違えば、サーバーは何も変えない。
 * @returns 成功か、失敗の理由。
 */
export async function requestReviewPost(
  id: string,
  runId: string,
): Promise<RequestReviewPostResult> {
  const response = await workItems[":id"]["review-post"]
    .$post({ param: { id: encodeURIComponent(id) }, json: { runId } })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  // RPC の型にない状態(500、403、415 など)も届きうる。数値として比べる。
  const status: number = response.status;
  if (status === 204) return { ok: true };
  if (status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 409) {
    // JSON として読めなくても、今の状態では頼めなかったものとして扱う。読み直すので、今の状態が出る。
    const payload = await response.json().catch(() => undefined);
    return {
      ok: false,
      reason: "conflict",
      conflict: reviewPostConflictOf(payload),
    };
  }
  if (response.status === 503) {
    const payload = await response.json().catch(() => undefined);
    if (isReviewPostReadFailed(payload)) {
      return { ok: false, reason: "read_failed" };
    }
  }
  return { ok: false, reason: "server" };
}

/**
 * 入力待ちの項目を続ける操作の結果。
 *
 * `invalid` は補足が決まりに合わないこと(400)、`conflict` は今の状態では続けられないこと(409)で、`conflict` の値は、サーバーが返した理由。
 * `not_found` は項目がないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type ContinueResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly ApiFieldError[];
    }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly conflict: ContinueConflict;
    }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * 入力待ちの項目に、補足を渡して続ける。続きの実行は、実行の枠が空いたときに、ファクトリーが始める。
 *
 * 失敗しても例外は投げず、理由を返す。入力を残したまま、理由を出すため。
 *
 * @param id 作業項目の ID。
 * @param inputRequestId 画面が見せた止まりの ID。今の止まりと違えば、サーバーは何も変えない。
 * @param note 補足。補足なしで続けるときは空の文字列。
 * @returns 成功か、失敗の理由。
 */
export async function continueWorkItem(
  id: string,
  inputRequestId: string,
  note: string,
): Promise<ContinueResult> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await workItems[":id"].continue
    .$post({
      param: { id: encodeURIComponent(id) },
      json: { inputRequestId, note },
    })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  // RPC の型にない状態(500、403、415 など)も届きうる。数値として比べる。
  const status: number = response.status;
  if (status === 204) return { ok: true };
  if (status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 400) return readFieldErrors(response);
  if (response.status === 409) {
    // JSON として読めなくても、今の状態では続けられなかったものとして扱う。読み直すので、今の状態が出る。
    const payload = await response.json().catch(() => undefined);
    return {
      ok: false,
      reason: "conflict",
      conflict: continueConflictOf(payload),
    };
  }
  return { ok: false, reason: "server" };
}

/**
 * 入力待ちの項目を、変更不要で完了にした結果。
 *
 * `conflict` は今の状態ではできないこと(409)で、断られ方(`CompleteNoChangeConflict`)を持つ。
 * `not_found` は項目がないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type CompleteNoChangeResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly conflict: CompleteNoChangeConflict;
    }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * 手つかずで止まった入力待ちの項目を、変更不要で完了にする。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @param inputRequestId 画面が見せた止まりの ID。今の止まりと違えば、サーバーは何も変えない。
 * @param closeIssue 元の Issue も閉じるか。人が選ぶ。
 * @returns 成功か、失敗の理由。
 */
export async function completeNoChange(
  id: string,
  inputRequestId: string,
  closeIssue: boolean,
): Promise<CompleteNoChangeResult> {
  const response = await workItems[":id"]["complete-no-change"]
    .$post({
      param: { id: encodeURIComponent(id) },
      json: { inputRequestId, closeIssue },
    })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  // RPC の型にない状態(500、403、415 など)も届きうる。数値として比べる。
  const status: number = response.status;
  if (status === 204) return { ok: true };
  if (status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 409) {
    // JSON として読めなければ、今の状態ではできなかったものとして扱う。読み直すので、今の状態が出る。
    const payload = await response.json().catch(() => undefined);
    return {
      ok: false,
      reason: "conflict",
      conflict: completeNoChangeConflictOf(payload),
    };
  }
  return { ok: false, reason: "server" };
}

/**
 * 実行を始めていない修正依頼を取り消す。実行を始めた依頼は取り消せない。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @returns 成功か、失敗の理由。`conflict` は、取り消せる依頼がないこと。
 */
export async function withdrawChangeRequest(
  id: string,
): Promise<ItemActionResult> {
  const response = await workItems[":id"]["change-request"]
    .$delete({ param: { id: encodeURIComponent(id) } })
    .catch(() => undefined);
  return toItemActionResult(response);
}

/**
 * 元の Issue の、本文の編集とコメントの追加の知らせを、確認済みにする。
 *
 * 知らせがなくても成功する。失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @param latestAt 画面が見せた変化の、いちばん新しい時刻(`issue.changes.latestAt`)。これより新しい変化は、消えない。
 * @returns 成功か、失敗の理由。
 */
export async function acknowledgeIssueChanges(
  id: string,
  latestAt: string,
): Promise<ItemActionResult> {
  const response = await workItems[":id"]["issue-changes"].ack
    .$post({ param: { id: encodeURIComponent(id) }, json: { latestAt } })
    .catch(() => undefined);
  return toItemActionResult(response);
}

/**
 * マージの後の問題(CI の失敗と revert)を、確認済みにする。
 *
 * 問題がなくても成功する。失敗しても例外は投げず、理由を返す。
 *
 * @param id 作業項目の ID。
 * @param problem 画面が見せた問題(`postMerge.problem`)。見た後に別の問題が増えていたときは、確認済みにならない。
 * @returns 成功か、失敗の理由。
 */
export async function acknowledgePostMergeProblem(
  id: string,
  problem: PostMergeProblemText,
): Promise<ItemActionResult> {
  const response = await workItems[":id"]["post-merge"].ack
    .$post({ param: { id: encodeURIComponent(id) }, json: { problem } })
    .catch(() => undefined);
  return toItemActionResult(response);
}

/**
 * PR をマージせずに閉じた実行に、閉じた理由を記録する。選び直しも同じ。
 *
 * 失敗しても例外は投げず、理由を返す。閉じた PR を持たない実行では `conflict` になる。
 *
 * @param id 作業項目の ID。
 * @param runId 実行の ID。
 * @param reason 選んだ理由。
 * @returns 成功か、失敗の理由。
 */
export async function recordCloseReason(
  id: string,
  runId: string,
  reason: CloseReason,
): Promise<ItemActionResult> {
  const response = await workItems[":id"].runs[":runId"]
    .$patch({
      param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
      json: { closeReason: reason },
    })
    .catch(() => undefined);
  return toItemActionResult(response);
}

/**
 * 並べ替えの結果。
 *
 * `conflict` は、動かした項目か直前の項目が、ほかで消されていたこと(404 と 409)。
 * `network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type MoveWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "conflict" | "network" | "server" };

/**
 * 作業項目を、`afterId` の項目の直後へ動かす。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 動かす作業項目の ID。
 * @param afterId 直前に来る作業項目の ID。先頭へ動かすときは null。
 * @returns 成功か、失敗の理由。
 */
export async function moveWorkItem(
  id: string,
  afterId: string | null,
): Promise<MoveWorkItemResult> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await workItems[":id"].move
    .$post({ param: { id: encodeURIComponent(id) }, json: { afterId } })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  // 204、404、409 以外(400、403、413、415、500 など)は `server` にまとめる。
  // RPC の型にない状態も届くので、数値として比べる。
  const status: number = response.status;
  if (status === 204) return { ok: true };
  if (status === 404 || status === 409)
    return { ok: false, reason: "conflict" };
  return { ok: false, reason: "server" };
}

/**
 * 終わっていない作業項目の一覧を、並び順のとおりに読む。終わった項目は、数だけを読む。
 *
 * @returns 並び順の一覧と、終わった項目の全体とプロダクトごとの数。
 * @throws 通信に失敗したときと、200 以外の応答のとき。ルーターのエラー画面が受け取る。
 */
export async function fetchWorkItems(): Promise<WorkItemList> {
  const response = await sendRequest(() => workItems.$get());
  // RPC の型には 200 しかないが、500 も届きうる。型で絞り込まれないよう、数値として比べる。
  const status: number = response.status;
  if (status !== 200) {
    throw new RequestFailure(`Failed to load work items: ${status}`);
  }
  return response.json();
}

/**
 * 登録したリポジトリごとの、設定のファイルの有無と、終わっていない初期設定の項目の有無を読む。
 *
 * 追加のダイアログが、リポジトリに合う種別を案内するのに使う。
 *
 * @returns 登録したリポジトリの状態。
 * @throws 通信に失敗したときと、200 以外の応答のとき。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchRepositorySetups(): Promise<
  readonly RepositorySetup[]
> {
  const response = await sendRequest(() => repositorySetups.$get());
  const status: number = response.status;
  if (status !== 200) {
    throw new RequestFailure(`Failed to load repository setups: ${status}`);
  }
  const { items } = await response.json();
  return items;
}

/**
 * 終わった(完了か中止の)作業項目を、終わった新しい順に読む。
 *
 * @param query.limit 読む件数の上限。
 * @param query.productId 絞るプロダクトの ID。undefined なら絞らない。
 * @returns 終わった新しい順の項目と、続きがあるか。
 * @throws 通信に失敗したときと、200 以外の応答のとき。ルーターのエラー画面が受け取る。
 */
export async function fetchFinishedWorkItems(query: {
  readonly limit: number;
  readonly productId: string | undefined;
}): Promise<FinishedWorkItemPage> {
  const response = await sendRequest(() =>
    workItems.done.$get({
      query: {
        limit: String(query.limit),
        ...(query.productId === undefined
          ? {}
          : { productId: query.productId }),
      },
    }),
  );
  // RPC の型には 200 と 400 しかないが、500 も届きうる。絞り込む前に、文に出す状態を数値として取っておく。
  // 比べるのは応答そのものにし、続く本文を 200 の型に絞り込む。
  const status: number = response.status;
  if (response.status !== 200) {
    throw new RequestFailure(`Failed to load finished work items: ${status}`);
  }
  return response.json();
}
