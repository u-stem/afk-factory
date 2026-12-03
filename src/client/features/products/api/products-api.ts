import { hc, type InferResponseType } from "hono/client";

import type { AppType } from "@/server/presentation/api";

// 同じオリジンの API を呼ぶ。`/api/products` のような、オリジンからのパスになる。
const products = hc<AppType>("/").api.products;

/** 1件のプロダクトの全体。登録したリポジトリを含む。 */
export type ProductDetail = InferResponseType<
  (typeof products)[":id"]["$get"],
  200
>;

/** 一覧に並べるプロダクト。生きているものだけで、作った順に並ぶ。 */
export type ProductSummary = InferResponseType<
  typeof products.$get,
  200
>["items"][number];

/**
 * 生きているプロダクトの一覧を、作った順に読む。
 *
 * @returns ID と名前の一覧。
 * @throws 通信に失敗したときと、200 以外の応答のとき。読めなかったときの扱いは、ルートの loader(`createProductListLoader`)が決める。
 */
export async function fetchProducts(): Promise<readonly ProductSummary[]> {
  const response = await products.$get();
  // RPC の型には 200 しかないが、500 も届きうる。型で絞り込まれないよう、数値として比べる。
  const status: number = response.status;
  if (status !== 200) throw new Error(`Failed to load products: ${status}`);
  const { items } = await response.json();
  return items;
}

/**
 * プロダクトを1件読む。
 *
 * @param id プロダクトの ID。URL から来た値で、UUID の形とは限らない。
 * @returns プロダクト。ない ID と、消したプロダクトなら undefined。
 * @throws 通信に失敗したときと、200 と 404 以外の応答のとき。
 */
export async function fetchProduct(
  id: string,
): Promise<ProductDetail | undefined> {
  // hono/client は値をそのまま URL に入れる。ルーターが復号した `..%2F` などが、別の API のパスにならないよう符号化する。
  const response = await products[":id"].$get({
    param: { id: encodeURIComponent(id) },
  });
  // RPC の型には 200 と 404 しかないが、500 も届きうる。絞り込む前に数値として取っておく。
  const status: number = response.status;
  if (response.status === 200) return response.json();
  if (response.status === 404) return undefined;
  throw new Error(`Failed to load the product: ${status}`);
}

/** 名前の欄のエラー。追加と改名の API が 400 と 409 で返す。 */
export type NameFieldError = InferResponseType<
  typeof products.$post,
  400
>["errors"][number];

/**
 * 名前の保存(追加と改名)の失敗。
 *
 * `invalid` は欄のエラー(400 と 409)、`not_found` はプロダクトがないこと(名前の変更だけで起きる)、
 * `network` は通信そのものの失敗、`server` はそれ以外の失敗の応答(500 など)を表す。
 */
export type NameSaveFailure =
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly NameFieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * プロダクトを追加する。失敗しても例外は投げず、理由を返す。ダイアログが、入力を残したまま理由を出すため。
 *
 * @param body 送る名前。前後の空白と文字の正規化は、サーバーが行う。
 * @returns 追加したプロダクトの ID か、失敗の理由。
 */
export async function addProduct(body: {
  readonly name: string;
}): Promise<{ readonly ok: true; readonly id: string } | NameSaveFailure> {
  // fetch が投げるのは、通信そのものが失敗したときだけである。
  const response = await products.$post({ json: body }).catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 201) {
    // 本文が JSON として読めないときも、`server` にする。
    const payload = await response.json().catch(() => undefined);
    if (payload === undefined) return { ok: false, reason: "server" };
    return { ok: true, id: payload.id };
  }
  if (response.status === 400 || response.status === 409) {
    return invalidName(response);
  }
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

// 名前の欄のエラーの応答(400 と 409)を、失敗の理由に直す。本文が JSON として読めないときは `server` にする。
async function invalidName(response: {
  readonly json: () => Promise<{ readonly errors: readonly NameFieldError[] }>;
}): Promise<NameSaveFailure> {
  const payload = await response.json().catch(() => undefined);
  if (payload === undefined) return { ok: false, reason: "server" };
  return { ok: false, reason: "invalid", errors: payload.errors };
}

/**
 * プロダクトの名前を変える。失敗しても例外は投げず、理由を返す。ダイアログが、入力を残したまま理由を出すため。
 *
 * @param id プロダクトの ID。
 * @param body 新しい名前。前後の空白と文字の正規化は、サーバーが行う。
 * @returns 成功か、失敗の理由。
 */
export async function renameProduct(
  id: string,
  body: { readonly name: string },
): Promise<{ readonly ok: true } | NameSaveFailure> {
  const response = await products[":id"]
    .$patch({ param: { id: encodeURIComponent(id) }, json: body })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 400 || response.status === 409) {
    return invalidName(response);
  }
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

/** 本文を読まない操作(削除と元に戻すなど)の結果。 */
type ActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

// 本文を読まない応答を、結果に直す。通信に失敗したときは undefined を受け取る。
function toActionResult(
  response: { readonly status: number } | undefined,
): ActionResult {
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

/**
 * プロダクトに削除の印を付ける。失敗しても例外は投げず、理由を返す。
 *
 * @param id プロダクトの ID。
 * @returns 成功か、失敗の理由。
 */
export async function deleteProduct(id: string): Promise<ActionResult> {
  const response = await products[":id"]
    .$delete({ param: { id: encodeURIComponent(id) } })
    .catch(() => undefined);
  return toActionResult(response);
}

/** プロダクトを戻した結果。`name_taken` は、生きている別のプロダクトに同じ名前があること。 */
type RestoreProductResult =
  ActionResult | { readonly ok: false; readonly reason: "name_taken" };

/** プロダクトを戻すのに失敗した理由。 */
export type ProductRestoreFailure = Extract<
  RestoreProductResult,
  { readonly ok: false }
>["reason"];

/**
 * プロダクトの削除の印を外す。失敗しても例外は投げず、理由を返す。
 *
 * @param id プロダクトの ID。
 * @returns 成功か、失敗の理由。
 */
export async function restoreProduct(
  id: string,
): Promise<RestoreProductResult> {
  // requestGuard が POST に JSON の Content-Type を求めるので、空のオブジェクトを本文にする。
  const response = await products[":id"].restore
    .$post({ param: { id: encodeURIComponent(id) }, json: {} })
    .catch(() => undefined);
  if (response?.status === 409) return { ok: false, reason: "name_taken" };
  return toActionResult(response);
}
