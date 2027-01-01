import type { InferRequestType, InferResponseType } from "hono/client";

import type { MockupPlace } from "@/client/features/work-items/lib/mockup-places";
import type { WorkFilter } from "@/client/features/work-items/lib/work-filter";
import { createApiClient } from "@/client/lib/api-client";
import { settle, toFieldErrors } from "@/client/lib/api-result";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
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
  type GateRedoConflict,
  gateRedoConflictOf,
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
  CloseReason,
  FinishedList,
  LeftoverIssue,
  PauseReason,
  RepositorySetup,
  Run,
  RunPhase,
  RunResult,
  StartBlocker,
  WorkItemDetail,
  WorkItemKind,
  WorkItemList,
  WorkItemRunSummary,
  WorkItemStatus,
  WorkItemSummary,
  WorkLog,
  WorkLogEntry,
} from "@/shared/api-types";
import { byDocument, type GateDocument } from "@/shared/gate-document-text";
import { noBody, tolerant, unexpectedStatus } from "@/shared/response-reading";

// 応答の型は、CLI と同じ `shared/api-types` から導く。この機能の部品が、ここから読めるようにする。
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
  WorkItemRunSummary,
  WorkItemStatus,
  WorkItemSummary,
  WorkLog,
  WorkLogEntry,
};

/** タスクの説明の要点。 */
export type ItemOverviewView = NonNullable<WorkItemDetail["overview"]>;

/** 終わった仕事の一覧の1回分。サブタスクに分けた仕事は、親のタスクが、サブタスクを持つ。`hasMore` は、続きの仕事があるか。 */
type FinishedWorkPage = {
  readonly works: readonly WorkItemSummary[];
  readonly hasMore: boolean;
};

/** 終わったタスクの一覧の1回分。`hasMore` は、続きのタスクがあるか。 */
export type FinishedWorkItemPage = FinishedList;

// 同じオリジンの API を呼ぶ。`/api/work-items` のような、オリジンからのパスになる。
const workItems = createApiClient<AppType>().api["work-items"];
const repositorySetups = createApiClient<AppType>().api["repository-setups"];

// 状態ごとの読み方のうち、操作をまたいで同じものの名前。`settle` の表の中で使う。
// 画面の結果の `reason` は、失敗の種類である。CLI の結果とは、言葉が違う。
const DONE = noBody({ ok: true } as const);
const NOT_FOUND = noBody({ ok: false, reason: "not_found" } as const);
const CONFLICT = noBody({ ok: false, reason: "conflict" } as const);
const STALE = noBody({ ok: false, reason: "stale" } as const);

// 400。本文の `errors` が、欄ごとの誤り。
// 本文が `null` や `{}` など、`errors` の並びを持たないときは、`server` にする。
const invalidOf = toFieldErrors<ApiFieldError>;

// 409。本文を、操作ごとの読み方(`read`)で、断られ方にする。JSON として読めない本文は、`server` にする。
function strictConflictBy<Conflict>(read: (payload: unknown) => Conflict) {
  return (payload: unknown) =>
    ({ ok: false, reason: "conflict", conflict: read(payload) }) as const;
}

// 409。`strictConflictBy` と同じだが、JSON として読めない本文は、`read` に undefined を渡して断られ方にする。
// 読み直せば今の状態が出るので、断られ方は、読めなくても決められる。
function tolerantConflictBy<Conflict>(read: (payload: unknown) => Conflict) {
  return tolerant(
    (payload: unknown) =>
      ({ ok: false, reason: "conflict", conflict: read(payload) }) as const,
  );
}

/** 追加の API に送る本文。 */
export type AddWorkItemBody = InferRequestType<typeof workItems.$post>["json"];

/** 画像つきの追加の API が 400 で返す、画像ごとの誤り。`index` は、送った順の 0 からの番号。 */
type ImageError = Extract<
  InferResponseType<
    (typeof workItems)["with-images"]["$post"],
    400
  >["errors"][number],
  { readonly index: number }
>;

/**
 * タスクを1件読む。
 *
 * @param id タスクの ID。URL から来た値で、UUID の形とは限らない。
 * @returns タスク。ない ID なら undefined。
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
 * タスクの実行を、新しい順に読む。
 *
 * @param id タスクの ID。URL から来た値で、UUID の形とは限らない。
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
 * @param id タスクの ID。URL から来た値で、UUID の形とは限らない。
 * @param runId 実行の ID。URL から来た値で、UUID の形とは限らない。
 * @returns 作業ログ。タスクか実行がない ID なら undefined。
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

/**
 * 実行の操作の録画を、丸ごと読む。
 *
 * `video` の `src` に API のパスを書くと、アクセスキーを添えられない。鍵を URL に入れないよう、ここで読んでから渡す。
 *
 * @param id タスクの ID。
 * @param runId 実行の ID。
 * @param signal 読むのをやめる合図。
 * @returns 録画。録画がなければ undefined。
 * @throws 通信に失敗したか、やめたときと、200 と 404 以外の応答のとき。
 */
export async function fetchRecording(
  id: string,
  runId: string,
  signal: AbortSignal,
): Promise<Blob | undefined> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await sendRequest(() =>
    workItems[":id"].runs[":runId"].recording.$get(
      {
        param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
      },
      { init: { signal } },
    ),
  );
  const status: number = response.status;
  if (status === 200) return response.blob();
  if (status === 404) return undefined;
  throw new RequestFailure(`Failed to load the recording: ${status}`);
}

/**
 * 実行の設計に添えた、画面のモックアップの HTML を読む。
 *
 * @param id タスクの ID。
 * @param runId 実行の ID。
 * @param signal 読むのをやめる合図。
 * @returns HTML。見本がなければ undefined。
 * @throws 通信に失敗したか、やめたときと、200 と 404 以外の応答のとき。
 */
export async function fetchDesignMockup(
  id: string,
  runId: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await sendRequest(() =>
    workItems[":id"].runs[":runId"].mockup.$get(
      {
        param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
      },
      { init: { signal } },
    ),
  );
  const status: number = response.status;
  if (response.status === 200) return (await response.json()).html;
  if (response.status === 404) return undefined;
  throw new RequestFailure(`Failed to load the mockup: ${status}`);
}

/**
 * 実装した画面を撮った画像を、丸ごと1枚読む。
 *
 * アクセスキーを URL に入れないよう、`fetchWorkItemImage` と同じく、ここで読んでから `img` に渡す。
 *
 * @param id タスクの ID。
 * @param runId 撮った実行の ID。
 * @param screen 画面の番号。記録の並び順で、1 から始まる。
 * @param width 幅。
 * @param signal 読むのをやめる合図。
 * @returns 画像。画像がなければ undefined。
 * @throws 通信に失敗したか、やめたときと、200 と 404 以外の応答のとき。
 */
export async function fetchScreenshot(
  id: string,
  runId: string,
  screen: number,
  width: "wide" | "narrow",
  signal: AbortSignal,
): Promise<Blob | undefined> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await sendRequest(() =>
    workItems[":id"].runs[":runId"].screenshots[":screen"][":width"].$get(
      {
        param: {
          id: encodeURIComponent(id),
          runId: encodeURIComponent(runId),
          screen: String(screen),
          width,
        },
      },
      { init: { signal } },
    ),
  );
  const status: number = response.status;
  if (status === 200) return response.blob();
  if (status === 404) return undefined;
  throw new RequestFailure(`Failed to load the screenshot: ${status}`);
}

/**
 * 実装した画面の画像と並べる、モックアップの HTML を読む。親のタスクのもののこともある。
 *
 * @param id タスクの ID。
 * @param runId 撮った実行の ID。モックアップを書いた実行ではない。
 * @param signal 読むのをやめる合図。
 * @returns HTML。モックアップがもう残っていなければ undefined。
 * @throws 通信に失敗したか、やめたときと、200 と 404 以外の応答のとき。
 */
export async function fetchScreenshotMockup(
  id: string,
  runId: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await sendRequest(() =>
    workItems[":id"].runs[":runId"].screenshots.mockup.$get(
      {
        param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
      },
      { init: { signal } },
    ),
  );
  const status: number = response.status;
  if (response.status === 200) return (await response.json()).html;
  if (response.status === 404) return undefined;
  throw new RequestFailure(`Failed to load the mockup: ${status}`);
}

/**
 * タスクに付けた画像を、丸ごと読む。
 *
 * `img` の `src` に API のパスを書くと、アクセスキーを添えられない。鍵を URL に入れないよう、ここで読んでから渡す。
 *
 * @param id タスクの ID。
 * @param imageId 画像の ID。
 * @param signal 読むのをやめる合図。
 * @returns 画像。画像がなければ undefined。
 * @throws 通信に失敗したか、やめたときと、200 と 404 以外の応答のとき。
 */
export async function fetchWorkItemImage(
  id: string,
  imageId: string,
  signal: AbortSignal,
): Promise<Blob | undefined> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  const response = await sendRequest(() =>
    workItems[":id"].images[":imageId"].$get(
      {
        param: {
          id: encodeURIComponent(id),
          imageId: encodeURIComponent(imageId),
        },
      },
      { init: { signal } },
    ),
  );
  const status: number = response.status;
  if (status === 200) return response.blob();
  if (status === 404) return undefined;
  throw new RequestFailure(`Failed to load the image: ${status}`);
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
 * @param id タスクの ID。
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
 * @param id タスクの ID。
 * @param runId 実行の ID。
 * @param head 画面が見せた、止めたコミット。
 * @returns 成功か、失敗の理由。
 */
export async function approvePush(
  id: string,
  runId: string,
  head: string,
): Promise<ApprovalResult> {
  return settle(
    workItems[":id"].runs[":runId"]["push-approval"].$post({
      param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
      json: { head },
    }),
    // 本文の形の誤り(400)は、画面が送らない形なので、`server` にする。
    { 200: DONE, 400: unexpectedStatus, 404: NOT_FOUND, 409: STALE },
  );
}

/** 設計の承認と一緒に送るもの。 */
export type DesignApproval = {
  readonly requirementsDigest?: string | undefined;
  readonly answers: readonly {
    readonly question: number;
    readonly answer: string;
  }[];
};

/**
 * 要件か設計の門で止めた実行の、文書を承認する。承認したら、ファクトリーが再開する。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param document 承認する文書。
 * @param id タスクの ID。
 * @param runId 実行の ID。
 * @param digest 画面が見せた文書の指紋。
 * @param design 設計の確認だけで送るもの。`requirementsDigest` は、一緒に承認する要件の指紋で、要件を一緒に見せていなければ省く。`answers` は、要点の問いへの答えで、なければ空。
 * @returns 成功か、失敗の理由。
 */
export async function approveGateDocument(
  document: GateDocument,
  id: string,
  runId: string,
  digest: string,
  design: DesignApproval = { answers: [] },
): Promise<ApprovalResult> {
  const { requirementsDigest, answers } = design;
  const run = workItems[":id"].runs[":runId"];
  const param = {
    id: encodeURIComponent(id),
    runId: encodeURIComponent(runId),
  };
  return settle(
    byDocument(document, {
      requirements: () =>
        run["requirements-approval"].$post({ param, json: { digest } }),
      design: () =>
        run["design-approval"].$post({
          param,
          json: {
            digest,
            ...(requirementsDigest === undefined ? {} : { requirementsDigest }),
            ...(answers.length === 0 ? {} : { answers: [...answers] }),
          },
        }),
    }),
    // 本文の形の誤り(400)は、画面が送らない形なので、`server` にする。
    { 200: DONE, 400: unexpectedStatus, 404: NOT_FOUND, 409: STALE },
  );
}

/**
 * 要件か設計のやり直しを頼んだ結果。
 *
 * `invalid` は注文が決まりに合わないこと(400)、`stale` は画面が見せた文書が今と違うか、もうやり直せない(409)こと。
 * `worktree_missing` は作業のフォルダがないこと、`unaffordable` は今の設定の上限が、もう1つの文書を書くには低いこと(どちらも 409)。
 * `not_found` はタスクか実行がないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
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
 * @param id タスクの ID。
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
  return settle(
    route.$post({
      param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
      json: { digest, note },
    }),
    {
      200: DONE,
      400: invalidOf,
      404: NOT_FOUND,
      // 本文が読めなければ、見せた文書が古いときと同じに扱う。画面を読み直す。
      409: tolerant(
        (payload: unknown) =>
          ({ ok: false, reason: gateRedoConflictOf(payload) }) as const,
      ),
    },
  );
}

/**
 * 設計の確認を待つ実行の、画面のモックアップだけを、注文を添えて直させる。設計の文は変わらない。
 *
 * 失敗しても例外は投げず、理由を返す。入力を残したまま、理由を出すため。
 *
 * @param id タスクの ID。
 * @param runId 実行の ID。
 * @param request 画面が見せた設計の指紋(`digest`)、人の注文(`note`)、注文が指す場所(`places`)。場所は、選んだ順で、空でもよい。
 * @returns 成功か、失敗の理由。`stale` は、見せた設計が今と違うか、もう直しを頼めないこと。
 */
export async function redoMockup(
  id: string,
  runId: string,
  request: {
    readonly digest: string;
    readonly note: string;
    readonly places: readonly MockupPlace[];
  },
): Promise<RedoGateResult> {
  return settle(
    workItems[":id"].runs[":runId"]["mockup-redo"].$post({
      param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
      json: { ...request, places: [...request.places] },
    }),
    {
      200: DONE,
      400: invalidOf,
      404: NOT_FOUND,
      409: tolerant(
        (payload: unknown) =>
          ({ ok: false, reason: gateRedoConflictOf(payload) }) as const,
      ),
    },
  );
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
 * @param id タスクの ID。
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
 * タスクを追加する。
 *
 * 失敗しても例外は投げず、理由を返す。ダイアログが、入力を残したまま理由を出すため。
 *
 * @param body 送る本文。
 * @returns 追加したタスクの ID か、失敗の理由。
 */
export async function addWorkItem(
  body: AddWorkItemBody,
): Promise<AddWorkItemResult> {
  // 本文が JSON として読めないときも、`server` にする。
  return settle(workItems.$post({ json: body }), {
    201: (payload) => ({ ok: true, id: payload.id }) as const,
    400: invalidOf,
  });
}

/** 画像つきの追加の結果。`invalid` は、画像ごとの誤りも持ちうる。 */
export type AddWorkItemWithImagesResult =
  | Exclude<AddWorkItemResult, { readonly reason: "invalid" }>
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly (ApiFieldError | ImageError)[];
    };

/**
 * 画像を付けて、タスクを追加する。画像を1枚でも保存できなければ、タスクも足されない。
 *
 * 失敗しても例外は投げず、理由を返す。理由は `addWorkItem` と同じである。
 *
 * @param body 送る本文。画像のない追加と同じ。
 * @param images 画像。1枚以上で、並びは付ける順。
 * @returns 追加したタスクの ID か、失敗の理由。
 */
export async function addWorkItemWithImages(
  body: AddWorkItemBody,
  images: readonly File[],
): Promise<AddWorkItemWithImagesResult> {
  return settle(
    workItems["with-images"].$post({
      form: { item: JSON.stringify(body), image: [...images] },
    }),
    {
      201: (payload) => ({ ok: true, id: payload.id }) as const,
      400: toFieldErrors<ApiFieldError | ImageError>,
    },
  );
}

/** 更新の API に送る本文。送った項目だけを変える。 */
export type UpdateWorkItemBody = InferRequestType<
  (typeof workItems)[":id"]["$patch"]
>["json"];

/**
 * 更新の結果。
 *
 * `not_found` はタスクがないこと、`network` は通信そのものの失敗、`server` は 400 と 404 以外の失敗の応答を表す。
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
 * タスクの値を変える。送った項目だけを変える。
 *
 * 失敗しても例外は投げず、理由を返す。編集のフォームが、入力を残したまま理由を出すため。
 *
 * @param id タスクの ID。
 * @param body 変えるタスク。
 * @returns 成功か、失敗の理由。
 */
export async function updateWorkItem(
  id: string,
  body: UpdateWorkItemBody,
): Promise<UpdateWorkItemResult> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  return settle(
    workItems[":id"].$patch({
      param: { id: encodeURIComponent(id) },
      json: body,
    }),
    { 204: DONE, 400: invalidOf, 404: NOT_FOUND },
  );
}

/**
 * 削除と、その取り消しの結果。
 *
 * `not_found` はタスクがないこと、`network` は通信そのものの失敗、`server` は 204 と 404 以外の応答を表す。
 */
export type DeletionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

// タスクを指す、本文を読まない操作の表の土台。204 は成功、404 はタスクなし。
// 表には、ルートが返さない状態を書けない。ルートごとに、足す状態を選ぶ。
const FOUND_RULES = { 204: DONE, 404: NOT_FOUND };

// 本文を送る操作の表。400 は画面が送らない形なので、`server` にする。
const BODY_SENT_RULES = { ...FOUND_RULES, 400: unexpectedStatus };

/**
 * タスクに削除の印を付ける。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @returns 成功か、失敗の理由。
 */
export async function deleteWorkItem(id: string): Promise<DeletionResult> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  return settle(
    workItems[":id"].$delete({ param: { id: encodeURIComponent(id) } }),
    FOUND_RULES,
  );
}

/**
 * タスクに付けた画像を1枚外す。外した画像は戻せない。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @param imageId 画像の ID。
 * @returns 成功か、失敗の理由。`not_found` は、タスクか画像がもうないこと。
 */
export async function removeWorkItemImage(
  id: string,
  imageId: string,
): Promise<DeletionResult> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  return settle(
    workItems[":id"].images[":imageId"].$delete({
      param: {
        id: encodeURIComponent(id),
        imageId: encodeURIComponent(imageId),
      },
    }),
    FOUND_RULES,
  );
}

/**
 * タスクの削除の印を外す。印のないタスクでも成功を返す。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @returns 成功か、失敗の理由。`not_found` は、タスクを完全に消してあること。
 */
export async function restoreWorkItem(id: string): Promise<DeletionResult> {
  // requestGuard が POST に JSON の Content-Type を求めるので、空のオブジェクトを本文にする。
  return settle(
    workItems[":id"].restore.$post({
      param: { id: encodeURIComponent(id) },
      json: {},
    }),
    BODY_SENT_RULES,
  );
}

/**
 * 状態を変える操作(一時停止、再開、中止、中止を元に戻す、やり直す)が失敗した理由。
 *
 * `not_found` はタスクがないこと、`conflict` は今の状態ではできないこと(409)を表す。
 * `network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type ItemActionFailure =
  "not_found" | "conflict" | "split_not_retryable" | "network" | "server";

/** 状態を変える操作の結果。 */
export type ItemActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: ItemActionFailure };

// 状態を変える操作の表。`BODY_SENT_RULES` に、今の状態ではできないこと(409)を足す。
const ITEM_ACTION_RULES = { ...BODY_SENT_RULES, 409: CONFLICT };

// 以下の操作は、requestGuard が POST に JSON の Content-Type を求めるので、どれも空のオブジェクトを本文にする。
// `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。

/**
 * 着手待ちのタスクを保留にする。保留のタスクは、ファクトリーが着手しない。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @returns 成功か、失敗の理由。
 */
export async function holdWorkItem(id: string): Promise<ItemActionResult> {
  return settle(
    workItems[":id"].hold.$post({
      param: { id: encodeURIComponent(id) },
      json: {},
    }),
    ITEM_ACTION_RULES,
  );
}

/**
 * 保留のタスクを、着手待ちに戻す。並びは、保留にする前の位置のまま。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @returns 成功か、失敗の理由。
 */
export async function releaseWorkItem(id: string): Promise<ItemActionResult> {
  return settle(
    workItems[":id"].release.$post({
      param: { id: encodeURIComponent(id) },
      json: {},
    }),
    ITEM_ACTION_RULES,
  );
}

/**
 * 進行中のタスクを一時停止にする。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @returns 成功か、失敗の理由。
 */
export async function pauseWorkItem(id: string): Promise<ItemActionResult> {
  return settle(
    workItems[":id"].pause.$post({
      param: { id: encodeURIComponent(id) },
      json: {},
    }),
    ITEM_ACTION_RULES,
  );
}

/**
 * 一時停止のタスクの再開を頼む。ファクトリーが、枠が空いたときに再開する。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @returns 成功か、失敗の理由。
 */
export async function resumeWorkItem(id: string): Promise<ItemActionResult> {
  return settle(
    workItems[":id"].resume.$post({
      param: { id: encodeURIComponent(id) },
      json: {},
    }),
    ITEM_ACTION_RULES,
  );
}

/**
 * 進行中、一時停止、失敗のタスクを中止する。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @returns 成功か、失敗の理由。
 */
export async function cancelWorkItem(id: string): Promise<ItemActionResult> {
  return settle(
    workItems[":id"].cancel.$post({
      param: { id: encodeURIComponent(id) },
      json: {},
    }),
    ITEM_ACTION_RULES,
  );
}

/**
 * 中止したタスクを、中止の前の状態に戻す。進行中か一時停止からの中止は一時停止に、失敗からの中止は失敗に戻る。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @returns 成功か、失敗の理由。`conflict` は、もう戻せないこと(PR を閉じての中止、片付けた後など)。
 */
export async function uncancelWorkItem(id: string): Promise<ItemActionResult> {
  return settle(
    workItems[":id"].uncancel.$post({
      param: { id: encodeURIComponent(id) },
      json: {},
    }),
    ITEM_ACTION_RULES,
  );
}

/**
 * 失敗か中止のタスクを、着手待ちに戻す。並び順は変えない。
 *
 * 失敗しても例外は投げず、理由を返す。サブタスクに分けた親を断られたときは `split_not_retryable` を返す。
 *
 * @param id タスクの ID。
 * @returns 成功か、失敗の理由。
 */
export async function retryWorkItem(id: string): Promise<ItemActionResult> {
  return settle(
    workItems[":id"].retry.$post({
      param: { id: encodeURIComponent(id) },
      json: {},
    }),
    {
      ...BODY_SENT_RULES,
      // サブタスクに分けた親は、どの状態でもやり直せない。古い画面のまま押したときに、理由を伝える。本文が読めなければ、ほかの 409 と同じに扱う。
      409: tolerant(
        (payload: unknown) =>
          ({
            ok: false,
            reason: isSplitNotRetryable(payload)
              ? "split_not_retryable"
              : "conflict",
          }) as const,
      ),
    },
  );
}

/**
 * 修正依頼を出した結果。
 *
 * `invalid` は内容が決まりに合わないこと(400)、`conflict` は今の状態では出せないこと(409)。
 * `conflict` の `reason` は、サーバーが返した理由。知らない理由(新しいサーバーが足したもの)は undefined。
 * `not_found` はタスクがないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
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
 * 確認待ちのタスクに、修正依頼を出す。依頼は、実行の枠が空いたときに、ファクトリーが始める。
 *
 * 失敗しても例外は投げず、理由を返す。ダイアログが、入力を残したまま理由を出すため。
 *
 * @param id タスクの ID。
 * @param content 依頼の内容。
 * @returns 成功か、失敗の理由。
 */
export async function requestChanges(
  id: string,
  content: string,
): Promise<RequestChangesResult> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  return settle(
    workItems[":id"]["change-request"].$post({
      param: { id: encodeURIComponent(id) },
      json: { content },
    }),
    {
      204: DONE,
      400: invalidOf,
      404: NOT_FOUND,
      // 本文が JSON として読めなければ `server` にする。読めても、`null` のようにオブジェクトでないことがある。
      409: strictConflictBy(requestConflictReasonOf),
    },
  );
}

/**
 * 衝突の解消を頼んだ結果。
 *
 * `conflict` は今の状態では頼めないこと(409)で、`conflict` の値は、サーバーが返した理由。知らない理由(新しいサーバーが足したもの)は undefined。
 * `not_found` はタスクがないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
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
 * 確認待ちのタスクの PR の、既定のブランチとの衝突を解消する依頼を並べる。依頼は、実行の枠が空いたときに、ファクトリーが始める。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @returns 成功か、失敗の理由。
 */
export async function requestConflictResolution(
  id: string,
): Promise<RequestConflictResolutionResult> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  // 409 の本文が JSON として読めなければ `server` にする。
  return settle(
    workItems[":id"]["conflict-resolution"].$post({
      param: { id: encodeURIComponent(id) },
      json: {},
    }),
    {
      204: DONE,
      400: unexpectedStatus,
      404: NOT_FOUND,
      409: strictConflictBy(resolutionConflictReasonOf),
    },
  );
}

/**
 * PR を閉じてやり直した結果と、PR を閉じて中止にした結果。違いは、断られ方(`Conflict`)だけである。
 *
 * `conflict` は今の状態ではできないこと(409)で、断られ方を持つ。
 * `close_failed` は、gh が終わりを返し、PR を閉じさせなかったこと(503)で、何も変わっていない。
 * `close_unconfirmed` は、gh が終わりを返さなかったこと(503)で、PR が閉じたかは分からない。
 * `not_found` はタスクがないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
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

// 503。gh が閉じられなかった。理由を読めない本文では、何が起きたか分からない。
// 閉じていないとは言わず、サーバーの失敗にする。
const closeFailed = tolerant(
  (payload: unknown) =>
    ({
      ok: false,
      reason: closeFailureCodeOf(payload) ?? "server",
    }) as const,
);

// PR を閉じる操作の表。409 の断られ方は、操作ごとの読み方(`readConflict`)で読む。
function closeRules<Conflict>(readConflict: (payload: unknown) => Conflict) {
  return {
    204: DONE,
    400: unexpectedStatus,
    404: NOT_FOUND,
    // JSON として読めなければ、閉じる前に断られたものとして扱う。読み直すので、今の状態が出る。
    409: tolerantConflictBy(readConflict),
    503: closeFailed,
  };
}

/**
 * 確認待ちのタスクの PR を閉じ、最初からやり直す。
 *
 * 失敗しても例外は投げず、理由を返す。ダイアログが、選んだ理由を残したまま、エラーを出すため。
 *
 * @param id タスクの ID。
 * @param reason PR を閉じた理由。
 * @param prNumber 人が確かめた PR の番号。ダイアログが開いたときに見せた番号である。今の PR と違えば、サーバーは何も閉じない。
 * @returns 成功か、失敗の理由。
 */
export async function closeAndRetryWorkItem(
  id: string,
  reason: CloseReason,
  prNumber: number,
): Promise<CloseAndRetryResult> {
  return settle(
    workItems[":id"]["close-and-retry"].$post({
      param: { id: encodeURIComponent(id) },
      json: { reason, prNumber },
    }),
    closeRules(closeAndRetryConflictOf),
  );
}

/**
 * 確認待ちのタスクの PR を閉じ、タスクを中止にする。
 *
 * 失敗しても例外は投げず、理由を返す。ダイアログが、選んだ理由を残したまま、エラーを出すため。
 *
 * @param id タスクの ID。
 * @param reason PR を閉じた理由。
 * @param prNumber 人が確かめた PR の番号。ダイアログが開いたときに見せた番号である。今の PR と違えば、サーバーは何も閉じない。
 * @returns 成功か、失敗の理由。
 */
export async function closeAndCancelWorkItem(
  id: string,
  reason: CloseReason,
  prNumber: number,
): Promise<CloseAndCancelResult> {
  return settle(
    workItems[":id"]["close-and-cancel"].$post({
      param: { id: encodeURIComponent(id) },
      json: { reason, prNumber },
    }),
    closeRules(closeAndCancelConflictOf),
  );
}

/**
 * 調査の結果を完了にした結果。
 *
 * `conflict` は今の状態ではできないこと(409)で、断られ方(`ConfirmConflict`)を持つ。
 * `not_found` はタスクがないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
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
 * @param id タスクの ID。
 * @param runId 人が結果を読んだ実行の ID。タスクの今の結果と違えば、サーバーは何も変えない。
 * @returns 成功か、失敗の理由。
 */
export async function confirmWorkItem(
  id: string,
  runId: string,
): Promise<ConfirmResult> {
  return settle(
    workItems[":id"].confirm.$post({
      param: { id: encodeURIComponent(id) },
      json: { runId },
    }),
    {
      204: DONE,
      400: unexpectedStatus,
      404: NOT_FOUND,
      // JSON として読めなければ、今の状態ではできなかったものとして扱う。読み直すので、今の状態が出る。
      409: tolerantConflictBy(confirmConflictOf),
    },
  );
}

/**
 * 投稿していないレビューを、あとから GitHub に投稿するよう頼んだ結果。
 *
 * `conflict` は今の状態では頼めないこと(409)で、`conflict` の値は、サーバーが返した理由。
 * `read_failed` は、GitHub で PR を読めなかったこと(503)で、何も変わっていない。
 * `not_found` はタスクがないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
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
 * @param id タスクの ID。
 * @param runId 人が読んだ結果の実行の ID。タスクの今の結果と違えば、サーバーは何も変えない。
 * @returns 成功か、失敗の理由。
 */
export async function requestReviewPost(
  id: string,
  runId: string,
): Promise<RequestReviewPostResult> {
  return settle(
    workItems[":id"]["review-post"].$post({
      param: { id: encodeURIComponent(id) },
      json: { runId },
    }),
    {
      204: DONE,
      400: unexpectedStatus,
      404: NOT_FOUND,
      // JSON として読めなくても、今の状態では頼めなかったものとして扱う。読み直すので、今の状態が出る。
      409: tolerantConflictBy(reviewPostConflictOf),
      // GitHub で PR を読めなかったと分かる本文だけを、`read_failed` にする。
      503: tolerant(
        (payload: unknown) =>
          ({
            ok: false,
            reason: isReviewPostReadFailed(payload) ? "read_failed" : "server",
          }) as const,
      ),
    },
  );
}

/**
 * 省いて完了にした再レビューを頼んだ結果。
 *
 * `conflict` は今の状態では頼めないこと(409)で、`conflict` の値は、サーバーが返した理由。
 * `not_found` はタスクがないこと、`read_failed` は GitHub で PR を読めなかったこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type RequestRereviewResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly conflict: RereviewConflict;
    }
  | {
      readonly ok: false;
      readonly reason: "not_found" | "read_failed" | "network" | "server";
    };

/**
 * 省いて完了にした再レビューを頼む。頼めたら、同じタスクが着手待ちに戻る。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @returns 成功か、失敗の理由。
 */
export async function requestRereview(
  id: string,
): Promise<RequestRereviewResult> {
  return settle(
    workItems[":id"].rereview.$post({
      param: { id: encodeURIComponent(id) },
      json: {},
    }),
    {
      204: DONE,
      400: unexpectedStatus,
      404: NOT_FOUND,
      409: tolerantConflictBy(rereviewConflictOf),
      503: tolerant(
        (payload: unknown) =>
          ({
            ok: false,
            reason: isReviewPostReadFailed(payload) ? "read_failed" : "server",
          }) as const,
      ),
    },
  );
}

/**
 * 完了したタスクの、マージした PR の監査を頼んだ結果。
 *
 * `conflict` は今の状態では頼めないこと(409)で、`conflict` の値は、サーバーが返した理由。
 * `not_found` はタスクがないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type RequestAuditResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly conflict: AuditRequestConflict;
    }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * 完了したタスクの、マージした PR の監査を頼む。足した監査のタスクは、読み直した詳細の `audit` に載り、「…」のメニューから開ける。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @returns 成功か、失敗の理由。
 */
export async function requestMergedAudit(
  id: string,
): Promise<RequestAuditResult> {
  return settle(
    workItems[":id"].audit.$post({
      param: { id: encodeURIComponent(id) },
      json: {},
    }),
    {
      // 足したタスクの ID と番号は、画面では使わない。
      201: () => ({ ok: true }) as const,
      400: unexpectedStatus,
      404: NOT_FOUND,
      // JSON として読めなくても、今の状態では頼めなかったものとして扱う。読み直すので、今の状態が出る。
      409: tolerantConflictBy(auditRequestConflictOf),
    },
  );
}

/**
 * 入力待ちのタスクを続ける操作の結果。
 *
 * `invalid` は補足が決まりに合わないこと(400)、`conflict` は今の状態では続けられないこと(409)で、`conflict` の値は、サーバーが返した理由。
 * `not_found` はタスクがないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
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
 * 入力待ちのタスクに、補足を渡して続ける。続きの実行は、実行の枠が空いたときに、ファクトリーが始める。
 *
 * 失敗しても例外は投げず、理由を返す。入力を残したまま、理由を出すため。
 *
 * @param id タスクの ID。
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
  return settle(
    workItems[":id"].continue.$post({
      param: { id: encodeURIComponent(id) },
      json: { inputRequestId, note },
    }),
    {
      204: DONE,
      400: invalidOf,
      404: NOT_FOUND,
      // JSON として読めなくても、今の状態では続けられなかったものとして扱う。読み直すので、今の状態が出る。
      409: tolerantConflictBy(continueConflictOf),
    },
  );
}

/**
 * 入力待ちのタスクを、変更不要で完了にした結果。
 *
 * `conflict` は今の状態ではできないこと(409)で、断られ方(`CompleteNoChangeConflict`)を持つ。
 * `not_found` はタスクがないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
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
 * 手つかずで止まった入力待ちのタスクを、変更不要で完了にする。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @param inputRequestId 画面が見せた止まりの ID。今の止まりと違えば、サーバーは何も変えない。
 * @param closeIssue 元の Issue も閉じるか。人が選ぶ。
 * @returns 成功か、失敗の理由。
 */
export async function completeNoChange(
  id: string,
  inputRequestId: string,
  closeIssue: boolean,
): Promise<CompleteNoChangeResult> {
  return settle(
    workItems[":id"]["complete-no-change"].$post({
      param: { id: encodeURIComponent(id) },
      json: { inputRequestId, closeIssue },
    }),
    {
      204: DONE,
      400: unexpectedStatus,
      404: NOT_FOUND,
      // JSON として読めなければ、今の状態ではできなかったものとして扱う。読み直すので、今の状態が出る。
      409: tolerantConflictBy(completeNoChangeConflictOf),
    },
  );
}

/**
 * マージの後に残った元の Issue を、閉じるか残すかを選んだ結果。
 *
 * `conflict` は、今の状態では選べないこと。理由(`conflict`)は、画面の文を決める。
 */
export type DecideLeftoverIssueResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly conflict: LeftoverIssueConflict;
    }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * マージの後に残った元の Issue を、閉じるか残すかを選ぶ。
 *
 * 閉じるほうの成功は、頼みを受けたことだけを表す。GitHub で閉じるのは、サーバーの見張りである。
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @param action `close` はファクトリーが閉じる。`keep` は残し、もう知らせない。
 * @returns 成功か、失敗の理由。
 */
export async function decideLeftoverIssue(
  id: string,
  action: "close" | "keep",
): Promise<DecideLeftoverIssueResult> {
  return settle(
    workItems[":id"]["leftover-issue"].$post({
      param: { id: encodeURIComponent(id) },
      json: { action },
    }),
    {
      204: DONE,
      400: unexpectedStatus,
      404: NOT_FOUND,
      // JSON として読めなければ、今の状態では選べないものとして扱う。読み直すので、今の状態が出る。
      409: tolerantConflictBy(leftoverIssueConflictOf),
    },
  );
}

/**
 * 実行を始めていない修正依頼を取り消す。実行を始めた依頼は取り消せない。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @returns 成功か、失敗の理由。`conflict` は、取り消せる依頼がないこと。
 */
export async function withdrawChangeRequest(
  id: string,
): Promise<ItemActionResult> {
  return settle(
    workItems[":id"]["change-request"].$delete({
      param: { id: encodeURIComponent(id) },
    }),
    { ...FOUND_RULES, 409: CONFLICT },
  );
}

/**
 * 元の Issue の、本文の編集とコメントの追加の知らせを、確認済みにする。
 *
 * 知らせがなくても成功する。失敗しても例外は投げず、理由を返す。
 *
 * @param id タスクの ID。
 * @param latestAt 画面が見せた変化の、いちばん新しい時刻(`issue.changes.latestAt`)。これより新しい変化は、消えない。
 * @returns 成功か、失敗の理由。
 */
export async function acknowledgeIssueChanges(
  id: string,
  latestAt: string,
): Promise<ItemActionResult> {
  return settle(
    workItems[":id"]["issue-changes"].ack.$post({
      param: { id: encodeURIComponent(id) },
      json: { latestAt },
    }),
    BODY_SENT_RULES,
  );
}

/**
 * PR をマージせずに閉じた実行に、閉じた理由を記録する。選び直しも同じ。
 *
 * 失敗しても例外は投げず、理由を返す。閉じた PR を持たない実行では `conflict` になる。
 *
 * @param id タスクの ID。
 * @param runId 実行の ID。
 * @param reason 選んだ理由。
 * @returns 成功か、失敗の理由。
 */
export async function recordCloseReason(
  id: string,
  runId: string,
  reason: CloseReason,
): Promise<ItemActionResult> {
  return settle(
    workItems[":id"].runs[":runId"].$patch({
      param: { id: encodeURIComponent(id), runId: encodeURIComponent(runId) },
      json: { closeReason: reason },
    }),
    ITEM_ACTION_RULES,
  );
}

/**
 * 並べ替えの結果。
 *
 * `conflict` は、動かしたタスクか直前のタスクが、ほかで消されていたこと(404 と 409)。
 * `network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type MoveWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "conflict" | "network" | "server" };

/**
 * タスクを、`afterId` のタスクの直後へ動かす。
 *
 * 失敗しても例外は投げず、理由を返す。
 *
 * @param id 動かすタスクの ID。
 * @param afterId 直前に来るタスクの ID。先頭へ動かすときは null。
 * @returns 成功か、失敗の理由。
 */
export async function moveWorkItem(
  id: string,
  afterId: string | null,
): Promise<MoveWorkItemResult> {
  // `fetchWorkItem` と同じく、ID を符号化して、別の API のパスにならないようにする。
  return settle(
    workItems[":id"].move.$post({
      param: { id: encodeURIComponent(id) },
      json: { afterId },
    }),
    // 404 と 409 は、どちらも `conflict` にする。ほかの状態は `server` にまとめる。
    { 204: DONE, 400: unexpectedStatus, 404: CONFLICT, 409: CONFLICT },
  );
}

/**
 * 終わっていないタスクの一覧を、並び順のとおりに読む。終わったタスクは、数だけを読む。
 *
 * @param signal 要求を中断する合図。
 * @returns 並び順の一覧と、終わったタスクの全体とプロダクトごとの数。
 * @throws 通信に失敗したときと、200 以外の応答のとき。ルーターのエラー画面が受け取る。
 */
export async function fetchWorkItems(
  signal?: AbortSignal,
): Promise<WorkItemList> {
  const response = await sendRequest(() =>
    workItems.$get(undefined, { init: { signal: signal ?? null } }),
  );
  // RPC の型には 200 しかないが、500 も届きうる。型で絞り込まれないよう、数値として比べる。
  const status: number = response.status;
  if (status !== 200) {
    throw new RequestFailure(`Failed to load work items: ${status}`);
  }
  return response.json();
}

/**
 * 登録したリポジトリごとの、設定のファイルの有無と、終わっていない初期設定のタスクの有無と、録画のコマンドの有無を読む。
 *
 * 追加のダイアログが、リポジトリに合う種別を案内することと、追加と編集のダイアログが、録画の欄を出すかを決めることに使う。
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
 * PR をマージした後も、元の Issue が残っているタスクを、マージの新しい順に読む。
 *
 * @returns 残っているタスク。プロダクトでは絞らない。
 * @throws 通信に失敗したときと、200 以外の応答のとき。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchLeftoverIssues(): Promise<readonly LeftoverIssue[]> {
  const response = await sendRequest(() => workItems["leftover-issues"].$get());
  const status: number = response.status;
  if (status !== 200) {
    throw new RequestFailure(`Failed to load leftover issues: ${status}`);
  }
  const { items } = await response.json();
  return items;
}

/**
 * 終わった(完了か中止の)タスクを、終わった新しい順に読む。
 *
 * @param query.limit 読む件数の上限。
 * @param query.productId 絞るプロダクトの ID。undefined なら絞らない。
 * @param query.search 題と番号で探す文。省くと絞らない。渡すと、番号がちょうど合うタスクが先に来る。
 * @param signal 要求を中断する合図。
 * @returns 終わった新しい順のタスクと、続きがあるか。
 * @throws 通信に失敗したときと、200 以外の応答のとき。ルーターのエラー画面が受け取る。
 */
export async function fetchFinishedWorkItems(
  query: {
    readonly limit: number;
    readonly productId: string | undefined;
    readonly search?: string;
  },
  signal?: AbortSignal,
): Promise<FinishedWorkItemPage> {
  const response = await sendRequest(() =>
    workItems.done.$get(
      {
        query: {
          limit: String(query.limit),
          ...(query.productId === undefined
            ? {}
            : { productId: query.productId }),
          ...(query.search === undefined ? {} : { search: query.search }),
        },
      },
      { init: { signal: signal ?? null } },
    ),
  );
  // RPC の型には 200 と 400 しかないが、500 も届きうる。絞り込む前に、文に出す状態を数値として取っておく。
  // 比べるのは応答そのものにし、続く本文を 200 の型に絞り込む。
  const status: number = response.status;
  if (response.status !== 200) {
    throw new RequestFailure(`Failed to load finished work items: ${status}`);
  }
  return response.json();
}

/**
 * 終わったタスクを持つ仕事を、最後に終わった新しい順に読む。サブタスクは、親の1件にまとまっている。
 *
 * @param query.limit 読む仕事の件数の上限。
 * @param query.productId 絞るプロダクトの ID。undefined なら絞らない。
 * @param query.filter 絞る条件。空なら絞らない。
 * @returns 仕事と、続きがあるか。
 * @throws 通信に失敗したときと、200 以外の応答のとき。ルーターのエラー画面が受け取る。
 */
export async function fetchFinishedWorks(query: {
  readonly limit: number;
  readonly productId: string | undefined;
  readonly filter: WorkFilter;
}): Promise<FinishedWorkPage> {
  const response = await sendRequest(() =>
    workItems["finished-works"].$get({
      query: {
        limit: String(query.limit),
        filter: JSON.stringify(query.filter),
        ...(query.productId === undefined
          ? {}
          : { productId: query.productId }),
      },
    }),
  );
  // RPC の型には 200 と 400 しかないが、500 も届きうる。`fetchFinishedWorkItems` と同じく、数値として取っておく。
  const status: number = response.status;
  if (response.status !== 200) {
    throw new RequestFailure(`Failed to load finished works: ${status}`);
  }
  return response.json();
}

/**
 * 終わっていないタスクのうち、条件に当たるものを探す。元の Issue が残っているタスクも含む。
 *
 * @param filter 絞る条件。
 * @returns 当たったタスクの ID。サブタスクと親は、それぞれ自分の条件で当たる。
 *   配列で返す。`Set` だと、読み直しのたびに違う値とみなされ、中身が同じでも一覧を描き直すため(`router.tsx` の `defaultStructuralSharing`)。
 * @throws 通信に失敗したときと、200 以外の応答のとき。ルーターのエラー画面が受け取る。
 */
export async function fetchOpenMatches(
  filter: WorkFilter,
): Promise<readonly string[]> {
  const response = await sendRequest(() =>
    workItems["open-matches"].$get({
      query: { filter: JSON.stringify(filter) },
    }),
  );
  // RPC の型には 200 と 400 しかないが、500 も届きうる。`fetchFinishedWorkItems` と同じく、数値として取っておく。
  const status: number = response.status;
  if (response.status !== 200) {
    throw new RequestFailure(`Failed to load matching work items: ${status}`);
  }
  return (await response.json()).ids;
}
