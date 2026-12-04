import { hc, type InferResponseType } from "hono/client";

import {
  type ActionResult,
  readFieldErrors,
  toActionResult,
} from "@/client/lib/api-result";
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
 * @throws 通信に失敗したときと、200 以外の応答のとき。読めなかったときの扱いは、ルートの loader が決める。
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
    return readFieldErrors(response);
  }
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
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
    return readFieldErrors(response);
  }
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

/** 登録したリポジトリ。`fullName` は GitHub が返した正式な `owner/name`。 */
export type RepositorySummary = ProductDetail["repositories"][number];

/** リポジトリの欄のエラー。登録の API が 400 と 503 で、戻す API が 400 で返す。 */
export type RepositoryFieldError = InferResponseType<
  (typeof products)[":id"]["repositories"]["$post"],
  400
>["errors"][number];

/** 名前だけの入力が2つ以上の owner で見つかったときの、登録の候補。`parent` はフォークの元。 */
export type RepositoryCandidate = Extract<
  RepositoryFieldError,
  { readonly code: "ambiguous" }
>["candidates"][number];

/**
 * リポジトリの登録の失敗。
 *
 * `invalid` は欄のエラー(400 と、`gh` を使えないときの 503)、`not_found` はプロダクトがないこと、
 * `network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type RepositorySaveFailure =
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly RepositoryFieldError[];
    }
  // `not_found` を分けて置く。呼び出し側が `not_found` を先に扱ったとき、残りの型が絞られるようにするため。
  | { readonly ok: false; readonly reason: "not_found" }
  | { readonly ok: false; readonly reason: "network" | "server" };

/**
 * 外したリポジトリを戻すのに失敗した理由。形は登録の失敗と同じ。
 *
 * `invalid` は 400(形の誤り、もう登録してある)で、何度試しても直らない。`not_found` は、プロダクトがもうないこと。
 */
export type RepositoryRestoreFailure = RepositorySaveFailure;

/**
 * プロダクトに、GitHub のリポジトリを登録する。失敗しても例外は投げず、理由を返す。
 *
 * サーバーが `gh` で GitHub に問い合わせるので、数秒かかることがある。
 *
 * @param productId プロダクトの ID。
 * @param body 利用者が入力した名前だけ、`owner/name` か URL。押した候補の正式な表記のこともある。形はサーバーが確かめる。
 * @returns 登録したリポジトリの ID か、失敗の理由。
 */
export async function addRepository(
  productId: string,
  body: { readonly repository: string },
): Promise<{ readonly ok: true; readonly id: string } | RepositorySaveFailure> {
  const response = await products[":id"].repositories
    .$post({ param: { id: encodeURIComponent(productId) }, json: body })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 201) {
    const payload = await response.json().catch(() => undefined);
    if (payload === undefined) return { ok: false, reason: "server" };
    return { ok: true, id: payload.id };
  }
  if (response.status === 404) return { ok: false, reason: "not_found" };
  // 503 は gh を使えないときで、本文の形は 400 と同じ。どちらも欄のエラーとして出す。
  if (response.status === 400 || response.status === 503) {
    return readFieldErrors(response);
  }
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

/** リポジトリを外した結果。`in_use` は使う項目があって断られたこと、`confirm_required` は確かめを求められたこと。 */
export type RepositoryRemoveResult =
  | ActionResult
  | { readonly ok: false; readonly reason: "in_use" }
  | {
      readonly ok: false;
      readonly reason: "confirm_required";
      readonly workItemCount: number;
    };

/**
 * プロダクトから、リポジトリを外す。失敗しても例外は投げず、理由を返す。
 *
 * 外すかはサーバーが決める。確かめのダイアログを開いている間に状況が変わっても、サーバーの判断が勝つ。
 *
 * @param productId プロダクトの ID。
 * @param repositoryId リポジトリの ID。
 * @param confirmed 待機中か失敗の項目が使うことを、利用者が確かめたか。
 * @returns 成功か、失敗の理由。`confirm_required` は、選び直しが要る作業項目の数を持つ。
 */
export async function removeRepository(
  productId: string,
  repositoryId: string,
  confirmed: boolean,
): Promise<RepositoryRemoveResult> {
  const response = await products[":id"].repositories[":repositoryId"]
    .$delete({
      param: {
        id: encodeURIComponent(productId),
        repositoryId: encodeURIComponent(repositoryId),
      },
      json: { confirmed },
    })
    .catch(() => undefined);
  if (response?.status === 409) {
    const payload = await response.json().catch(() => undefined);
    if (payload === undefined) return { ok: false, reason: "server" };
    return payload.code === "in_use"
      ? { ok: false, reason: "in_use" }
      : {
          ok: false,
          reason: "confirm_required",
          workItemCount: payload.workItemCount,
        };
  }
  return toActionResult(response);
}

/**
 * 外したリポジトリを、同じ正式な表記で登録し直す。GitHub には問い合わせない。失敗しても例外は投げない。
 *
 * @param productId プロダクトの ID。
 * @param fullName 外す前の正式な `owner/name`。
 * @returns 成功か、失敗の理由。
 */
export async function restoreRepository(
  productId: string,
  fullName: string,
): Promise<{ readonly ok: true } | RepositoryRestoreFailure> {
  const response = await products[":id"].repositories.restore
    .$post({
      param: { id: encodeURIComponent(productId) },
      json: { fullName },
    })
    .catch(() => undefined);
  if (response?.status === 400) return readFieldErrors(response);
  return toActionResult(response);
}
