import { hc, type InferRequestType, type InferResponseType } from "hono/client";

import { failure, usageError } from "@/cli/errors";
import type { AppType } from "@/server/presentation/api";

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

/** 作業項目の一覧に並べる1件。 */
export type WorkItemSummary = InferResponseType<
  WorkItemsRoute["$get"],
  200
>["items"][number];

/** 未完了の一覧と、完了した項目の数。 */
export type WorkItemList = InferResponseType<WorkItemsRoute["$get"], 200>;

/** 完了と中止の一覧。 */
export type FinishedList = InferResponseType<
  WorkItemsRoute["done"]["$get"],
  200
>;

/** 作業項目1件の全体。 */
export type WorkItemDetail = InferResponseType<WorkItemRoute["$get"], 200>;

/** 実行1回の記録。 */
export type Run = InferResponseType<
  WorkItemRoute["runs"]["$get"],
  200
>["items"][number];

/** プロダクトの要約。 */
export type Product = InferResponseType<
  Client["api"]["products"]["$get"],
  200
>["items"][number];

/** ファクトリーの状態。 */
export type Factory = InferResponseType<Client["api"]["factory"]["$get"], 200>;

/** 人の出番の1件。 */
export type Attention = Factory["attention"][number];

/** 作業項目の状態。 */
export type WorkItemStatus = WorkItemSummary["status"];

/** 作業項目の種別。 */
export type WorkItemKind = WorkItemSummary["kind"];

/** 追加の入力。入口(`source`)は、クライアントが `cli` に決める。 */
export type AddInput = Omit<
  InferRequestType<WorkItemsRoute["$post"]>["json"],
  "source"
>;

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
export type FieldErrors = InferResponseType<
  WorkItemsRoute["$post"],
  400
>["errors"];

/** 追加の結果。 */
type AddResult =
  | { readonly kind: "ok"; readonly id: string }
  | { readonly kind: "invalid"; readonly errors: FieldErrors };

/** 変更の結果。 */
export type UpdateResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "invalid"; readonly errors: FieldErrors };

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
  readonly listProducts: () => Promise<readonly Product[]>;
  readonly getFactory: () => Promise<Factory>;
  /** 自動進行を入れるか切る。ほかの設定は送らない。 */
  readonly setAutoRun: (on: boolean) => Promise<void>;
};

// 想定外の応答。状態コードを示し、サーバーを起こし直すよう促す。
function unexpected(status: number, base: string): Error {
  if (status === 403) {
    return failure(
      "afk-factory が要求を断りました（HTTP 403）。",
      `接続先は 127.0.0.1 か localhost にしてください。今の接続先: ${base}`,
    );
  }
  return failure(
    `afk-factory が想定外の応答を返しました（HTTP ${status}）。`,
    "git pull の後なら、サーバーを再起動してください（bun start）。CLI とサーバーの版が食い違っている可能性があります。",
  );
}

/**
 * 接続先の URL を確かめる。
 *
 * @param text `AFK_FACTORY_URL` の値。
 * @returns 末尾の `/` を除いた URL。
 * @throws {CliError} http か https の URL でないとき(使い方の誤り)。
 */
export function parseBaseUrl(text: string): string {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw usageError(
      `接続先の URL を読めません: ${text}`,
      "AFK_FACTORY_URL には http://127.0.0.1:23500 のような URL を書いてください。",
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw usageError(
      `接続先は http か https の URL にしてください: ${text}`,
      "AFK_FACTORY_URL には http://127.0.0.1:23500 のような URL を書いてください。",
    );
  }
  return url.origin;
}

/**
 * サーバーの API を呼ぶクライアントを作る。
 *
 * 失敗は、つながらないときと想定外の応答のときに `CliError` を投げる。
 * 項目がないことと、今の状態ではできないことは、結果の値で返す。
 *
 * @param base 接続先の URL(`parseBaseUrl` を通したもの)。
 * @param transport HTTP を送る関数。
 * @returns CLI が使える操作。
 */
export function createClient(base: string, transport: Transport): AfkApi {
  const api = hc<AppType>(base, { fetch: transport }).api;
  const items = api["work-items"];

  // つながらなかったときは、接続先と起動のコマンドを示して終える。
  async function send<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch {
      // 理由の文は、Bun の英語の文で、読んでも次の手が変わらないので、出さない。
      throw failure(
        `afk-factory に接続できませんでした（${base}）。`,
        "サーバーを起動してください: bun start\n別の接続先は AFK_FACTORY_URL で指せます。",
      );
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

  return {
    async listWorkItems() {
      const response = await send(() => items.$get());
      const status: number = response.status;
      if (response.status === 200) {
        return readJson(() => response.json(), status);
      }
      throw unexpected(status, base);
    },
    async listFinishedWorkItems({ limit, productId }) {
      const response = await send(() =>
        items.done.$get({
          query: {
            limit: String(limit),
            ...(productId === undefined ? {} : { productId }),
          },
        }),
      );
      const status: number = response.status;
      if (response.status === 200) {
        return readJson(() => response.json(), status);
      }
      throw unexpected(status, base);
    },
    async getWorkItem(id) {
      const response = await send(() => items[":id"].$get({ param: { id } }));
      const status: number = response.status;
      if (response.status === 200) {
        return readJson(() => response.json(), status);
      }
      if (status === 404) return undefined;
      throw unexpected(status, base);
    },
    async listRuns(id) {
      const response = await send(() =>
        items[":id"].runs.$get({ param: { id } }),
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
      const response = await send(() =>
        items.$post({ json: { ...input, source: "cli", hold } }),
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
    async updateWorkItem(id, input) {
      const response = await send(() =>
        items[":id"].$patch({ param: { id }, json: input }),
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
      const response = await send(() =>
        items[":id"].move.$post({ param: { id }, json: { afterId } }),
      );
      return toActionResult(response.status);
    },
    async deleteWorkItem(id) {
      const response = await send(() =>
        items[":id"].$delete({ param: { id } }),
      );
      return toActionResult(response.status);
    },
    async restoreWorkItem(id) {
      const response = await send(() =>
        items[":id"].restore.$post({ param: { id }, json: {} }),
      );
      return toActionResult(response.status);
    },
    async act(action, id) {
      const response = await send(() =>
        items[":id"][action].$post({ param: { id }, json: {} }),
      );
      return toActionResult(response.status);
    },
    async listProducts() {
      const response = await send(() => api.products.$get());
      const status: number = response.status;
      if (response.status === 200) {
        const body = await readJson(() => response.json(), status);
        return body.items;
      }
      throw unexpected(status, base);
    },
    async getFactory() {
      const response = await send(() => api.factory.$get());
      const status: number = response.status;
      if (response.status === 200) {
        return readJson(() => response.json(), status);
      }
      throw unexpected(status, base);
    },
    async setAutoRun(on) {
      const response = await send(() =>
        api.factory.settings.$patch({ json: { autoRun: on } }),
      );
      const status: number = response.status;
      if (status !== 204) throw unexpected(status, base);
    },
  };
}
