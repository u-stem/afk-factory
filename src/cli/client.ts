import { hc, type InferRequestType } from "hono/client";

import { failure, usageError } from "@/cli/errors";
import { excerpt } from "@/cli/lib/text";
import type { AppType } from "@/server/presentation/api";
import type { ConflictReason } from "@/server/presentation/conflict-reasons";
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
  AuditProposals,
  AuditProposalTreatment,
  CloseReason,
  Factory,
  FinishedList,
  Metrics,
  MetricsSeries,
  ProductSummary,
  RepeatedFailures,
  Run,
  SettingChanges,
  WorkItemDetail,
  WorkItemList,
  WorkItemReadiness,
} from "@/shared/api-types";

/** HTTP を送る関数。本物は `fetch`、テストでは偽物を渡す。 */
export type Transport = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

/** 既定の接続先。`bun start` の URL である(`docs/guide/running.md` の「起動」)。 */
export const DEFAULT_URL = "http://127.0.0.1:23500";

type Client = ReturnType<typeof hc<AppType>>;
type WorkItemsRoute = Client["api"]["work-items"];
type WorkItemRoute = WorkItemsRoute[":id"];

// 応答の型は、画面と同じ `shared/api-types` から導く。コマンドが読みやすいよう、ここからも出す。
export type { FinishedList, Run, WorkItemDetail, WorkItemList };

/** プロダクトの要約。 */
export type Product = ProductSummary;

/** 追加の入力。入口(`source`)は、クライアントが `cli` に決める。 */
export type AddInput = Omit<
  InferRequestType<WorkItemsRoute["$post"]>["json"],
  "source"
>;

/** 登録の前の確かめの入力。追加の入力と同じ形である。 */
type CheckInput = Omit<AddInput, "causedBy">;

/** 変更の入力。送った項目だけを変える。 */
export type UpdateInput = InferRequestType<WorkItemRoute["$patch"]>["json"];

/** 項目の状態を変える操作。 */
export type ItemAction =
  "retry" | "hold" | "release" | "pause" | "resume" | "cancel" | "uncancel";

/** 項目を指す操作の結果。`conflict` は、今の状態ではできないこと。 */
type ActionResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict" };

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

/** 区切った期間の数字の結果。`invalid` は、区切りが多すぎるか、始まりが今日より後であること。 */
type MetricsSeriesResult =
  | { readonly kind: "ok"; readonly series: MetricsSeries }
  | { readonly kind: "invalid"; readonly errors: FieldErrors };

/** 繰り返している失敗の結果。`invalid` は、サーバーが断った問い合わせ(claude の版の形)。 */
type RepeatedFailuresResult =
  | { readonly kind: "ok"; readonly report: RepeatedFailures }
  | { readonly kind: "invalid"; readonly errors: FieldErrors };

/** 追加の結果。 */
type AddResult =
  | { readonly kind: "ok"; readonly id: string }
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

/** 入力待ちの項目を続けた結果。`conflict` の `reason` で、今は続けられないか、見せた止まりから変わっていたかが分かる。 */
type ContinueResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "invalid"; readonly errors: FieldErrors }
  | { readonly kind: "conflict"; readonly reason: ContinueConflict };

/** 入力待ちの項目を、変更不要で完了にした結果。`conflict` の `reason` で、今は完了にできないか、見せた止まりから変わっていたか、作業のフォルダに変更が残っているかが分かる。 */
type CompleteNoChangeResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict"; readonly reason: CompleteNoChangeConflict };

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
  /** ない項目なら undefined。 */
  readonly getWorkItem: (id: string) => Promise<WorkItemDetail | undefined>;
  /** ない項目なら undefined。新しい順。 */
  readonly listRuns: (id: string) => Promise<readonly Run[] | undefined>;
  readonly addWorkItem: (input: AddInput, hold: boolean) => Promise<AddResult>;
  /** 項目を足す前に、人に質問せずに最後までやり遂げられるかを確かめる。何も足さない。エージェントを1回起こすので、答えまで時間がかかる。 */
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
  /** 確認待ちの項目に、修正依頼を出す。出どころは、サーバーが人に決める。 */
  readonly requestChanges: (
    id: string,
    content: string,
  ) => Promise<RequestChangesResult>;
  /** 確認待ちの項目の PR の、既定のブランチとの衝突を解消する依頼を並べる。修正依頼の1つで、出どころは、サーバーが人に決める。 */
  readonly resolveConflict: (id: string) => Promise<ResolveConflictResult>;
  /** 確認待ちの項目の PR を閉じ、最初からやり直す。閉じた理由と、人が確かめた PR の番号は必須。 */
  readonly closeAndRetry: (
    id: string,
    reason: CloseReason,
    prNumber: number,
  ) => Promise<CloseAndRetryResult>;
  /** 確認待ちの項目の PR を閉じ、項目を中止にする。閉じた理由と、人が確かめた PR の番号は必須。 */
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
  /** 入力待ちの項目に、補足を渡して続ける。人が見た止まりの ID は必須。補足なしは、空の文字列で渡す。 */
  readonly continueWorkItem: (
    id: string,
    inputRequestId: string,
    note: string,
  ) => Promise<ContinueResult>;
  /** 手つかずで止まった入力待ちの項目を、変更不要で完了にする。人が見た止まりの ID は必須。`closeIssue` は、元の Issue も閉じるか。 */
  readonly completeNoChange: (
    id: string,
    inputRequestId: string,
    closeIssue: boolean,
  ) => Promise<CompleteNoChangeResult>;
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
  /** 期間の、監査の改善の案の一覧。日付の決まりは `getMetrics` と同じである。 */
  readonly getAuditProposals: (period: {
    readonly since: string | undefined;
    readonly until: string | undefined;
  }) => Promise<AuditProposals>;
  /** 監査の改善の案の扱いを変える。案の番号は、いまある案の番号である。今の扱いと同じでも成功する。ない番号は `not_found`。 */
  readonly setAuditProposalTreatment: (
    number: number,
    treatment: AuditProposalTreatment,
  ) => Promise<{ readonly kind: "ok" } | { readonly kind: "not_found" }>;
  /** 設定の履歴。新しい順に、上限の件数まで。日付の決まりは `getMetrics` と同じで、件数の範囲は、呼ぶ側が確かめる。 */
  readonly listSettingChanges: (query: {
    readonly since: string | undefined;
    readonly until: string | undefined;
    readonly limit: number;
  }) => Promise<SettingChanges>;
  /** 自動進行を入れるか切る。ほかの設定は送らない。 */
  readonly setAutoRun: (on: boolean) => Promise<void>;
};

/** サーバーが受け取れる、要求の本文の上限(バイト)。`src/server/main.ts` の `MAX_REQUEST_BODY_BYTES` と同じ値にする。 */
export const MAX_BODY_BYTES = 512 * 1024;

/** 接続先に書ける名前。サーバーが `Host` として受ける名前と同じである(`server/presentation/request-guard.ts`)。 */
const LOOPBACK_HOSTS: readonly string[] = ["127.0.0.1", "localhost"];

/** 要求ごとに待つ時間の上限(ミリ秒)。超えたら、つなぎ直さずに止める。 */
export type Timeouts = {
  /** 読むだけの要求。サーバーは、処理中の要求を 10 秒(`Bun.serve` の idleTimeout)で切るので、それより少し長くする。 */
  readonly read: number;
  /** 項目を足す、直す、並べ替える、保留にするなど、すぐ終わる変更。 */
  readonly write: number;
  /**
   * 時間のかかる変更(やり直し、PR を閉じてやり直す、一時停止、再開、中止、中止の取り消し、削除、削除の取り消し)。
   * エージェントを止めたり、git や gh を待ったりする。サーバーが1回の要求を握る上限(MCP の入口の 12 分)に合わせる。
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

// 想定外の応答。状態コードを示し、サーバーを起こし直すよう促す。
function unexpected(status: number, base: string): Error {
  if (status === 403) {
    return failure(
      "afk-factory が要求を断りました（HTTP 403）。",
      `接続先は 127.0.0.1 か localhost にしてください。今の接続先: ${base}`,
    );
  }
  if (status === 413) {
    return failure(
      `説明が大きすぎてサーバーが受け取れませんでした（HTTP 413）。要求の本文は ${MAX_BODY_BYTES / 1024} KiB までです。`,
      "説明を短くしてください。",
    );
  }
  return failure(
    `afk-factory が想定外の応答を返しました（HTTP ${status}）。`,
    "git pull の後ならサーバーを再起動してください（bun start）。CLI とサーバーの版が食い違っている可能性があります。",
  );
}

const URL_HINT =
  "AFK_FACTORY_URL には http://127.0.0.1:23500 のような URL を書いてください。";

/**
 * 接続先の URL を確かめる。
 *
 * 作業項目のタイトルや説明を、この Mac の外に出さないよう、`http` で、宛先が `127.0.0.1` か `localhost` の URL だけを受ける。
 * サーバーも、それ以外の宛先を断る(`server/presentation/request-guard.ts`)。
 *
 * @param text `AFK_FACTORY_URL` の値。
 * @returns 末尾の `/` と、パスを除いた URL。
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
      "作業項目のタイトルや説明をほかのマシンに送らないためです。サーバーもそれ以外の宛先を断ります。",
    );
  }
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
  return ms < 60_000 ? `${ms / 1000} 秒` : `${ms / 60_000} 分`;
}

// 送れなかった理由ごとに、文と次の手を決める。`changes` は、サーバーの記録を変える要求か。
function transportFailure(
  error: unknown,
  base: string,
  ms: number,
  changes: boolean,
): Error {
  if (error instanceof DOMException && error.name === "TimeoutError") {
    const hint =
      "サーバーが重いか、止まっているかもしれません。少し待ってもう一度試してください。";
    return failure(
      `afk-factory から、${waited(ms)}待っても答えがありませんでした（${base}）。`,
      changes
        ? `${hint}\n変更の操作はサーバーの側では済んでいるかもしれません。afkctl list か afkctl show で確かめてから、やり直してください。`
        : hint,
    );
  }
  if (codeOf(error) === "UnexpectedRedirect") {
    return failure(
      `afk-factory の接続先が別の宛先へ移そうとしました（${base}）。`,
      "移し先には従いません。作業項目の内容を別の宛先に送らないためです。\n接続先は AFK_FACTORY_URL で確かめてください。",
    );
  }
  // そのほかは、つながらなかったことにする。理由の文は、Bun の英語の文で、読んでも次の手が変わらないので、出さない。
  return failure(
    `afk-factory に接続できませんでした（${base}）。`,
    "サーバーを起動してください: bun start\n別の接続先は AFK_FACTORY_URL で指せます。",
  );
}

/**
 * サーバーの API を呼ぶクライアントを作る。
 *
 * 失敗は、つながらないとき、答えが遅いとき、リダイレクトされたとき、想定外の応答のときに `CliError` を投げる。
 * 項目がないことと、今の状態ではできないことは、結果の値で返す。
 * リダイレクトには従わない。作業項目の内容を、接続先と別の宛先に送らないため。
 *
 * @param base 接続先の URL(`parseBaseUrl` を通したもの)。
 * @param transport HTTP を送る関数。
 * @param timeouts 要求ごとに待つ時間の上限。
 * @returns CLI が使える操作。
 */
export function createClient(
  base: string,
  transport: Transport,
  timeouts: Timeouts = DEFAULT_TIMEOUTS,
): AfkApi {
  const api = hc<AppType>(base, { fetch: transport }).api;
  const items = api["work-items"];

  // 要求ごとに、待つ時間と、リダイレクトに従わない指定を付ける。失敗は、理由ごとの文にして終える。
  // `changes` は、サーバーの記録を変える要求か。省くと、読むだけの要求の時間(`read`)でなければ、変える要求とみなす。
  // 読むだけの要求は、記録を変えない。それ以外は、時間切れの後に、サーバーの側で済んでいるかもしれない。
  async function send<T>(
    call: (options: { readonly init: RequestInit }) => Promise<T>,
    ms: number,
    changes = ms !== timeouts.read,
  ): Promise<T> {
    try {
      return await call({
        init: { signal: AbortSignal.timeout(ms), redirect: "error" },
      });
    } catch (error) {
      throw transportFailure(error, base, ms, changes);
    }
  }

  // 本文を JSON として読む。JSON でなければ、別のものが答えているか、版が違う。
  async function readJson<T>(read: () => Promise<T>, status: number) {
    try {
      return await read();
    } catch {
      throw unexpected(status, base);
    }
  }

  // 項目を指す操作の結果。204 は成功、404 は項目なし、409 は今の状態ではできない。
  function toActionResult(status: number): ActionResult {
    if (status === 204) return { kind: "ok" };
    if (status === 404) return { kind: "not_found" };
    if (status === 409) return { kind: "conflict" };
    throw unexpected(status, base);
  }

  // PR を閉じる操作の結果。204 は成功、404 は項目なし、409 は今の状態ではできない、503 は gh が閉じられなかった。
  // 409 の断られ方は、操作ごとの読み方(`readConflict`)で読む。
  async function closeResultOf<Conflict>(
    response: {
      readonly status: number;
      readonly json: () => Promise<unknown>;
    },
    readConflict: (body: unknown) => Conflict,
  ): Promise<ClosePullRequestResult<Conflict>> {
    const status: number = response.status;
    if (status === 204) return { kind: "ok" };
    if (status === 404) return { kind: "not_found" };
    if (status === 409) {
      const body = await readJson(() => response.json(), status);
      return { kind: "conflict", reason: readConflict(body) };
    }
    if (status === 503) {
      const body = await readJson(() => response.json(), status);
      const code = closeFailureCodeOf(body);
      if (code === undefined) throw unexpected(status, base);
      return { kind: code };
    }
    throw unexpected(status, base);
  }

  return {
    async listWorkItems() {
      const response = await send(
        (options) => items.$get(undefined, options),
        timeouts.read,
      );
      const status: number = response.status;
      if (response.status === 200) {
        return readJson(() => response.json(), status);
      }
      throw unexpected(status, base);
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
      const status: number = response.status;
      if (response.status === 200) {
        return readJson(() => response.json(), status);
      }
      throw unexpected(status, base);
    },
    async getWorkItem(id) {
      const response = await send(
        (options) => items[":id"].$get({ param: { id } }, options),
        timeouts.read,
      );
      const status: number = response.status;
      if (response.status === 200) {
        return readJson(() => response.json(), status);
      }
      if (status === 404) return undefined;
      throw unexpected(status, base);
    },
    async listRuns(id) {
      const response = await send(
        (options) => items[":id"].runs.$get({ param: { id } }, options),
        timeouts.read,
      );
      const status: number = response.status;
      if (response.status === 200) {
        const body = await readJson(() => response.json(), status);
        return body.items;
      }
      if (status === 404) return undefined;
      throw unexpected(status, base);
    },
    async addWorkItem(input, hold) {
      const response = await send(
        (options) =>
          items.$post({ json: { ...input, source: "cli", hold } }, options),
        timeouts.write,
      );
      const status: number = response.status;
      if (response.status === 201) {
        const { id } = await readJson(() => response.json(), status);
        return { kind: "ok", id };
      }
      if (response.status === 400) {
        const body = await readJson(() => response.json(), status);
        return { kind: "invalid", errors: body.errors };
      }
      throw unexpected(status, base);
    },
    async checkWorkItemReadiness(input) {
      // エージェントを待つので、遅い要求の時間で待つ。何も変えないので、時間切れの文に、変更の注意は添えない。
      const response = await send(
        (options) => items.readiness.$post({ json: input }, options),
        timeouts.slow,
        false,
      );
      const status: number = response.status;
      if (response.status === 200) {
        return {
          kind: "ok",
          readiness: await readJson(() => response.json(), status),
        };
      }
      if (response.status === 400) {
        const body = await readJson(() => response.json(), status);
        return { kind: "invalid", errors: body.errors };
      }
      if (response.status === 409) return { kind: "busy" };
      throw unexpected(status, base);
    },
    async updateWorkItem(id, input) {
      const response = await send(
        (options) =>
          items[":id"].$patch({ param: { id }, json: input }, options),
        timeouts.write,
      );
      const status: number = response.status;
      if (status === 204) return { kind: "ok" };
      if (status === 404) return { kind: "not_found" };
      if (response.status === 400) {
        const body = await readJson(() => response.json(), status);
        return { kind: "invalid", errors: body.errors };
      }
      throw unexpected(status, base);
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
      return toActionResult(response.status);
    },
    async deleteWorkItem(id) {
      const response = await send(
        (options) => items[":id"].$delete({ param: { id } }, options),
        timeouts.slow,
      );
      return toActionResult(response.status);
    },
    async restoreWorkItem(id) {
      const response = await send(
        (options) =>
          items[":id"].restore.$post({ param: { id }, json: {} }, options),
        timeouts.slow,
      );
      return toActionResult(response.status);
    },
    async act(action, id) {
      const response = await send(
        (options) =>
          items[":id"][action].$post({ param: { id }, json: {} }, options),
        SLOW_ACTIONS.has(action) ? timeouts.slow : timeouts.write,
      );
      return toActionResult(response.status);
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
      return closeResultOf(response, closeAndRetryConflictOf);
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
      return closeResultOf(response, closeAndCancelConflictOf);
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
      const status: number = response.status;
      if (response.status === 204) return { kind: "ok" };
      if (response.status === 404) return { kind: "not_found" };
      if (response.status === 409) {
        const body = await readJson(() => response.json(), status);
        return { kind: "conflict", reason: confirmConflictOf(body) };
      }
      throw unexpected(status, base);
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
      const status: number = response.status;
      if (response.status === 204) return { kind: "ok" };
      if (response.status === 404) return { kind: "not_found" };
      if (response.status === 409) {
        const body = await readJson(() => response.json(), status);
        return { kind: "conflict", reason: reviewPostConflictOf(body) };
      }
      if (response.status === 503) {
        const body = await readJson(() => response.json(), status);
        if (isReviewPostReadFailed(body)) return { kind: "read_failed" };
      }
      throw unexpected(status, base);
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
      const status: number = response.status;
      if (response.status === 204) return { kind: "ok" };
      if (response.status === 404) return { kind: "not_found" };
      if (response.status === 400) {
        const body = await readJson(() => response.json(), status);
        return { kind: "invalid", errors: body.errors };
      }
      if (response.status === 409) {
        const body = await readJson(() => response.json(), status);
        return { kind: "conflict", reason: continueConflictOf(body) };
      }
      throw unexpected(status, base);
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
      const status: number = response.status;
      if (response.status === 204) return { kind: "ok" };
      if (response.status === 404) return { kind: "not_found" };
      if (response.status === 409) {
        const body = await readJson(() => response.json(), status);
        return { kind: "conflict", reason: completeNoChangeConflictOf(body) };
      }
      throw unexpected(status, base);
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
      const status: number = response.status;
      if (response.status === 204) return { kind: "ok" };
      if (response.status === 404) return { kind: "not_found" };
      if (response.status === 400) {
        const body = await readJson(() => response.json(), status);
        return { kind: "invalid", errors: body.errors };
      }
      if (response.status === 409) {
        const body = await readJson(() => response.json(), status);
        return { kind: "conflict", reason: requestConflictReasonOf(body) };
      }
      throw unexpected(status, base);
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
      const status: number = response.status;
      if (response.status === 204) return { kind: "ok" };
      if (response.status === 404) return { kind: "not_found" };
      if (response.status === 409) {
        const body = await readJson(() => response.json(), status);
        return { kind: "conflict", reason: resolutionConflictReasonOf(body) };
      }
      throw unexpected(status, base);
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
      return toActionResult(response.status);
    },
    async withdrawChangeRequest(id) {
      const response = await send(
        (options) =>
          items[":id"]["change-request"].$delete({ param: { id } }, options),
        timeouts.write,
      );
      const status: number = response.status;
      if (response.status === 204) return { kind: "ok" };
      if (response.status === 404) return { kind: "not_found" };
      if (response.status === 409) {
        const body = await readJson(() => response.json(), status);
        return { kind: "conflict", reason: body.reason };
      }
      throw unexpected(status, base);
    },
    async listProducts() {
      const response = await send(
        (options) => api.products.$get(undefined, options),
        timeouts.read,
      );
      const status: number = response.status;
      if (response.status === 200) {
        const body = await readJson(() => response.json(), status);
        return body.items;
      }
      throw unexpected(status, base);
    },
    async getFactory() {
      const response = await send(
        (options) => api.factory.$get(undefined, options),
        timeouts.read,
      );
      const status: number = response.status;
      if (response.status === 200) {
        return readJson(() => response.json(), status);
      }
      throw unexpected(status, base);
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
      const status: number = response.status;
      if (response.status === 200) {
        return readJson(() => response.json(), status);
      }
      throw unexpected(status, base);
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
      const status: number = response.status;
      if (response.status === 200) {
        return {
          kind: "ok",
          series: await readJson(() => response.json(), status),
        };
      }
      if (response.status === 400) {
        const body = await readJson(() => response.json(), status);
        return { kind: "invalid", errors: body.errors };
      }
      throw unexpected(status, base);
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
      const status: number = response.status;
      if (response.status === 200) {
        return {
          kind: "ok",
          report: await readJson(() => response.json(), status),
        };
      }
      if (response.status === 400) {
        const body = await readJson(() => response.json(), status);
        return { kind: "invalid", errors: body.errors };
      }
      throw unexpected(status, base);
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
      const status: number = response.status;
      if (response.status === 200) {
        return readJson(() => response.json(), status);
      }
      throw unexpected(status, base);
    },
    async setAuditProposalTreatment(number, treatment) {
      const response = await send(
        (options) =>
          api["audit-proposals"][":number"].$patch(
            { param: { number: String(number) }, json: { treatment } },
            options,
          ),
        timeouts.write,
      );
      const status: number = response.status;
      if (response.status === 204) return { kind: "ok" };
      if (response.status === 404) return { kind: "not_found" };
      throw unexpected(status, base);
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
      const status: number = response.status;
      if (response.status === 200) {
        return readJson(() => response.json(), status);
      }
      throw unexpected(status, base);
    },
    async setAutoRun(on) {
      const response = await send(
        (options) =>
          api.factory.settings.$patch({ json: { autoRun: on } }, options),
        timeouts.write,
      );
      const status: number = response.status;
      if (status !== 204) throw unexpected(status, base);
    },
  };
}
