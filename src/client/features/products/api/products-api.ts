import type { InferResponseType } from "hono/client";

import { reasonOfServerCode } from "@/client/features/products/lib/create-extension";
import { createApiClient } from "@/client/lib/api-client";
import {
  type ActionResult,
  readFieldErrors,
  toActionResult,
} from "@/client/lib/api-result";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import type { ProductSummary } from "@/shared/api-types";

// 同じオリジンの API を呼ぶ。`/api/products` のような、オリジンからのパスになる。
const api = createApiClient<AppType>().api;
const products = api.products;
const github = api.github;

/** 1件のプロダクトの全体。登録したリポジトリを含む。 */
export type ProductDetail = InferResponseType<
  (typeof products)[":id"]["$get"],
  200
>;

// 一覧に並べるプロダクト。生きているものだけで、作った順に並ぶ。`afkctl` と同じ `shared/api-types` から導く。
export type { ProductSummary };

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
  const response = await sendRequest(() =>
    products[":id"].$get({ param: { id: encodeURIComponent(id) } }),
  );
  // RPC の型には 200 と 404 しかないが、500 も届きうる。絞り込む前に数値として取っておく。
  const status: number = response.status;
  if (response.status === 200) return response.json();
  if (response.status === 404) return undefined;
  throw new RequestFailure(`Failed to load the product: ${status}`);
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

/** Issue のラベルの接頭辞の欄のエラー。決める API が 400 で返す。 */
type IssueLabelFieldError = InferResponseType<
  (typeof products)[":id"]["issue-label"]["$put"],
  400
>["errors"][number];

/**
 * Issue のラベルの接頭辞を決める失敗。
 *
 * `invalid` は欄のエラー(400)、`not_found` はプロダクトがないこと、
 * `network` は通信そのものの失敗、`server` はそれ以外の失敗の応答(500 など)を表す。
 */
export type IssueLabelSaveFailure =
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly IssueLabelFieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * プロダクトの Issue のラベルの接頭辞を決める。失敗しても例外は投げず、理由を返す。
 *
 * @param id プロダクトの ID。
 * @param prefix 新しい接頭辞。空文字は、ファクトリー全体の接頭辞に合わせる。文字の決まりはサーバーが確かめる。
 * @returns 成功か、失敗の理由。
 */
export async function setProductIssueLabel(
  id: string,
  prefix: string,
): Promise<{ readonly ok: true } | IssueLabelSaveFailure> {
  const response = await products[":id"]["issue-label"]
    .$put({ param: { id: encodeURIComponent(id) }, json: { prefix } })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 400) return readFieldErrors(response);
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

/** 実行の上限の更新が返す、欄のエラーの1件。 */
type RunLimitsFieldError = InferResponseType<
  (typeof products)[":id"]["run-limits"]["$put"],
  400
>["errors"][number];

/** 実行の上限の更新の失敗。 */
export type RunLimitsSaveFailure =
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly RunLimitsFieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * プロダクトの、1回の実行の時間と金額の上限の上書きを保存する。失敗しても例外は投げず、理由を返す。
 *
 * @param id プロダクトの ID。
 * @param limits 項目ごとの値。null は、全体の設定に従う。数でない値も、そのまま送り、サーバーに確かめさせる。
 * @returns 成功か、失敗の理由。
 */
export async function setProductRunLimits(
  id: string,
  limits: {
    readonly timeLimitMinutes: number | string | null;
    readonly budgetUsd: number | string | null;
  },
): Promise<{ readonly ok: true } | RunLimitsSaveFailure> {
  const response = await products[":id"]["run-limits"]
    .$put({ param: { id: encodeURIComponent(id) }, json: limits })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 400) return readFieldErrors(response);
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

/** リポジトリの欄のエラー。登録と戻す API が、400 と 503 で返す。 */
export type RepositoryFieldError = InferResponseType<
  (typeof products)[":id"]["repositories"]["$post"],
  400
>["errors"][number];

/**
 * リポジトリの登録の失敗。
 *
 * `invalid` は欄のエラー(400)、`unavailable` は gh で問い合わせられなかったこと(503。欄のエラーを持つ)、
 * `not_found` はプロダクトがないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type RepositorySaveFailure =
  | {
      readonly ok: false;
      readonly reason: "invalid" | "unavailable";
      readonly errors: readonly RepositoryFieldError[];
    }
  // `not_found` を分けて置く。呼び出し側が `not_found` を先に扱ったとき、残りの型が絞られるようにするため。
  | { readonly ok: false; readonly reason: "not_found" }
  | { readonly ok: false; readonly reason: "network" | "server" };

/** 外したリポジトリを戻すのに失敗した理由。形は登録の失敗と同じ。 */
export type RepositoryRestoreFailure = RepositorySaveFailure;

// 欄のエラーの応答を読む。503 は、gh で問い合わせられなかったことにする。
async function readRepositoryErrors(response: {
  readonly status: number;
  readonly json: () => Promise<{
    readonly errors: readonly RepositoryFieldError[];
  }>;
}): Promise<RepositorySaveFailure> {
  const read = await readFieldErrors(response);
  if (read.reason === "server" || response.status === 400) return read;
  return { ok: false, reason: "unavailable", errors: read.errors };
}

/**
 * プロダクトに、候補の一覧から選んだリポジトリを登録する。失敗しても例外は投げず、理由を返す。
 *
 * サーバーが GitHub に確かめ直すので、数秒かかることがある。
 *
 * @param productId プロダクトの ID。
 * @param body 選んだリポジトリの GitHub の ID。
 * @returns 登録したリポジトリの ID か、失敗の理由。
 */
export async function addRepository(
  productId: string,
  body: { readonly githubId: string },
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
  if (response.status === 400 || response.status === 503) {
    return readRepositoryErrors(response);
  }
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

/** リポジトリを外した結果。`in_use` は使うタスクがあって断られたこと、`confirm_required` は確かめを求められたこと。 */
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
 * @param confirmed 着手待ちか失敗のタスクが使うことを、利用者が確かめたか。
 * @returns 成功か、失敗の理由。`confirm_required` は、選び直しが要るタスクの数を持つ。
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
 * 外したリポジトリを、登録し直す。サーバーが GitHub に確かめ直す。失敗しても例外は投げない。
 *
 * @param productId プロダクトの ID。
 * @param reference 外したリポジトリの GitHub の ID。ID を持たない行だったときだけ、正式な `owner/name`。
 * @returns 成功か、失敗の理由。
 */
export async function restoreRepository(
  productId: string,
  reference: { readonly githubId: string } | { readonly fullName: string },
): Promise<{ readonly ok: true } | RepositoryRestoreFailure> {
  const response = await products[":id"].repositories.restore
    .$post({ param: { id: encodeURIComponent(productId) }, json: reference })
    .catch(() => undefined);
  if (response?.status === 400 || response?.status === 503) {
    return readRepositoryErrors(response);
  }
  return toActionResult(response);
}

type RepositoryCheckRoute =
  (typeof products)[":id"]["repositories"][":repositoryId"]["repository-check"];

/**
 * 「再確認」が確かめ直せなかった理由。
 *
 * `not_found` はプロダクトかリポジトリがないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答、
 * `gh` は gh で問い合わせられなかったことで、種類を `code` に持つ。
 */
export type RecheckFailure =
  | { readonly ok: false; readonly reason: "not_found" }
  | { readonly ok: false; readonly reason: "network" | "server" }
  | {
      readonly ok: false;
      readonly reason: "gh";
      readonly code: InferResponseType<
        RepositoryCheckRoute["$post"],
        503
      >["code"];
    };

/**
 * リポジトリを使えるかと、設定のファイルを、その場で確かめ直させる。失敗しても例外は投げず、理由を返す。
 *
 * 結果は、プロダクトを読み直して受け取る。数秒かかることがある。使えないと分かったときも、成功として返す(行がその理由を出す)。
 *
 * @param productId プロダクトの ID。
 * @param repositoryId リポジトリの行の ID。
 * @returns 成功か、失敗の理由。
 */
export async function recheckRepository(
  productId: string,
  repositoryId: string,
): Promise<{ readonly ok: true } | RecheckFailure> {
  const response = await products[":id"].repositories[":repositoryId"][
    "repository-check"
  ]
    .$post({
      param: {
        id: encodeURIComponent(productId),
        repositoryId: encodeURIComponent(repositoryId),
      },
      json: {},
    })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 503) {
    const payload = await response.json().catch(() => undefined);
    return payload === undefined
      ? { ok: false, reason: "server" }
      : { ok: false, reason: "gh", code: payload.code };
  }
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

/** プロダクトに結んだ拡張リポジトリ。着手できない理由(`blocker`)を持つ。 */
export type ExtensionSummary = NonNullable<ProductDetail["extension"]>;

/**
 * 拡張リポジトリを取り込み直して、中身を、その場で読み直させる。失敗しても例外は投げず、理由を返す。
 *
 * 結果は、プロダクトを読み直して受け取る。数秒かかることがある。使ってはいけないか、取り込めないと分かったときも、成功として返す(行がその理由を出す)。
 * gh で問い合わせられなかったときは、種類を持つ失敗として返す(リポジトリの「再確認」と同じ形)。
 *
 * @param productId プロダクトの ID。
 * @returns 成功か、失敗の理由。
 */
export async function recheckExtension(
  productId: string,
): Promise<{ readonly ok: true } | RecheckFailure> {
  const response = await products[":id"].extension.check
    .$post({ param: { id: encodeURIComponent(productId) }, json: {} })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 503) {
    const payload = await response.json().catch(() => undefined);
    return payload === undefined
      ? { ok: false, reason: "server" }
      : { ok: false, reason: "gh", code: payload.code };
  }
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

/** 登録の候補の一覧と、サーバーが gh で読んだ時刻(ISO 8601)。 */
export type RepositoryCandidateList = InferResponseType<
  typeof github.repositories.$get,
  200
>;

/** 登録の候補。`fullName` は GitHub の正式な `owner/name`。 */
export type RepositoryCandidate = RepositoryCandidateList["items"][number];

/** 候補の一覧を読めなかった理由。`gh` は、gh で問い合わせられなかったことで、種類を `code` に持つ。 */
export type CandidateListFailure =
  | { readonly ok: false; readonly reason: "network" | "server" }
  | {
      readonly ok: false;
      readonly reason: "gh";
      readonly code: InferResponseType<
        typeof github.repositories.$get,
        503
      >["code"];
    };

/**
 * 登録の候補の一覧を読む。失敗しても例外は投げず、理由を返す。
 *
 * サーバーは、10分以内に読んだ一覧を覚えていれば、GitHub に問い合わせずにそれを返す。
 *
 * @param refresh 覚えた一覧を使わずに、読み直させるか。
 * @param purpose 候補の使い道。使い道ごとに、もう一方に使われているリポジトリがサーバーで除かれる。
 * @returns 一覧か、読めなかった理由。
 */
export async function fetchRepositoryCandidates(
  refresh: boolean,
  purpose: "work" | "extension",
): Promise<
  | { readonly ok: true; readonly list: RepositoryCandidateList }
  | CandidateListFailure
> {
  const response = await github.repositories
    .$get({
      query: refresh ? { refresh: "1", for: purpose } : { for: purpose },
    })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 200) {
    const list = await response.json().catch(() => undefined);
    return list === undefined
      ? { ok: false, reason: "server" }
      : { ok: true, list };
  }
  if (response.status === 503) {
    const payload = await response.json().catch(() => undefined);
    return payload === undefined
      ? { ok: false, reason: "server" }
      : { ok: false, reason: "gh", code: payload.code };
  }
  return { ok: false, reason: "server" };
}

/** プロダクトに結んだ拡張リポジトリ。`fullName` は、結んだときに GitHub が返した正式な `owner/name`。 */
export type ProductExtension = NonNullable<ProductDetail["extension"]>;

/** 拡張リポジトリの欄のエラー。結ぶ API が、400 と 503 で返す。 */
export type ExtensionFieldError = InferResponseType<
  (typeof products)[":id"]["extension"]["$put"],
  400
>["errors"][number];

/**
 * 拡張リポジトリを結ぶのに失敗した理由。
 *
 * `invalid` は欄のエラー(400)、`unavailable` は gh で問い合わせられなかったこと(503。欄のエラーを持つ)、
 * `not_found` はプロダクトがないこと、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type ExtensionSaveFailure =
  | {
      readonly ok: false;
      readonly reason: "invalid" | "unavailable";
      readonly errors: readonly ExtensionFieldError[];
    }
  // `not_found` を分けて置く。呼び出し側が `not_found` を先に扱ったとき、残りの型が絞られるようにするため。
  | { readonly ok: false; readonly reason: "not_found" }
  | { readonly ok: false; readonly reason: "network" | "server" };

// 結ぶ API を呼んで、応答を読む。`ifEmpty` が真なら、結んでいるものがないときだけ結ばせる。
async function putExtension(
  productId: string,
  githubId: string,
  ifEmpty: boolean,
): Promise<
  | { readonly ok: true }
  | ExtensionSaveFailure
  | { readonly ok: false; readonly reason: "occupied" }
> {
  const response = await products[":id"].extension
    .$put({
      param: { id: encodeURIComponent(productId) },
      json: ifEmpty ? { githubId, ifEmpty } : { githubId },
    })
    .catch(() => undefined);
  if (response?.status === 400 || response?.status === 503) {
    const read = await readFieldErrors(response);
    if (read.reason === "server" || response.status === 400) return read;
    return { ok: false, reason: "unavailable", errors: read.errors };
  }
  if (response?.status === 409) return { ok: false, reason: "occupied" };
  return toActionResult(response);
}

/**
 * プロダクトに、候補の一覧から選んだリポジトリを、拡張リポジトリとして結ぶ。失敗しても例外は投げず、理由を返す。
 *
 * 前の拡張リポジトリは置き換わる。サーバーが GitHub に確かめ直すので、数秒かかることがある。
 *
 * @param productId プロダクトの ID。
 * @param body 選んだリポジトリの GitHub の ID。
 * @returns 成功か、失敗の理由。
 */
export async function setProductExtension(
  productId: string,
  body: { readonly githubId: string },
): Promise<{ readonly ok: true } | ExtensionSaveFailure> {
  const result = await putExtension(productId, body.githubId, false);
  // 空のときに限らないので、別のリポジトリを結んでいても、サーバーは `occupied` を返さない。
  return !result.ok && result.reason === "occupied"
    ? { ok: false, reason: "server" }
    : result;
}

/** 外した拡張リポジトリを結び直せなかった理由。`occupied` は、今は別のリポジトリを結んでいること。 */
export type ExtensionRestoreFailure =
  ExtensionSaveFailure | { readonly ok: false; readonly reason: "occupied" };

/**
 * 外した拡張リポジトリを、結び直す。結んでいるものがないときだけ結ぶ。失敗しても例外は投げず、理由を返す。
 *
 * 別のリポジトリを結んでいれば、置き換えずに `occupied` を返す。サーバーが GitHub に確かめ直す。
 *
 * @param productId プロダクトの ID。
 * @param githubId 外したリポジトリの GitHub の ID。
 * @returns 成功か、失敗の理由。
 */
export async function restoreProductExtension(
  productId: string,
  githubId: string,
): Promise<{ readonly ok: true } | ExtensionRestoreFailure> {
  return putExtension(productId, githubId, true);
}

/** 拡張リポジトリを外した結果。`changed` は、今結んでいるものが外すつもりのものと違うか、何も結んでいないこと。 */
export type ExtensionClearResult =
  ActionResult | { readonly ok: false; readonly reason: "changed" };

/**
 * プロダクトの拡張リポジトリを外す。失敗しても例外は投げず、理由を返す。
 *
 * 今結んでいるものが `githubId` と同じときだけ、サーバーが外す。別の画面で結び直した後に、古い画面が消さないため。
 *
 * @param productId プロダクトの ID。
 * @param githubId 外すつもりのリポジトリの GitHub の ID。
 * @returns 成功か、失敗の理由。
 */
export async function clearProductExtension(
  productId: string,
  githubId: string,
): Promise<ExtensionClearResult> {
  const response = await products[":id"].extension
    .$delete({
      param: { id: encodeURIComponent(productId) },
      json: { githubId },
    })
    .catch(() => undefined);
  if (response?.status === 409) return { ok: false, reason: "changed" };
  return toActionResult(response);
}

/** 拡張リポジトリを新しく作る API が、名前の欄に返すエラー。400 と 503 で返す。 */
export type CreateExtensionFieldError = InferResponseType<
  (typeof products)[":id"]["extension"]["repository"]["$post"],
  400
>["errors"][number];

/**
 * 拡張リポジトリを新しく作れなかった理由。
 *
 * GitHub にリポジトリが残るのは、`not_linked`(作ったが結べなかった。名前を持つ)だけである。
 * `unconfirmed`、`network`、`server` は、作ったかどうか分からない。
 * - `invalid`: 名前が決まりに合わないか、GitHub が断った(欄のエラーを持つ。何も作っていない)
 * - `unavailable`: gh で問い合わせられなかった(欄のエラーを持つ。何も作っていない)
 * - `not_found`: プロダクトがない
 * - `occupied`: もう拡張リポジトリを結んでいる。何も作っていない
 * - `rate_limited`: 1時間に作れる数(`limit`)に達している。何も作っていない
 * - `unconfirmed`: gh が、作ったかどうかを答えなかった
 * - `template_unreadable`: 同梱のひな形を読めない。何も作っていない
 * - `git_identity_unusable`: 利用者の git の名前かメールアドレスが、ないか、使えない形である。何も作っていない
 * - `factory_held`: 新しい作業の開始を止めている(更新の準備)。何も作っていない
 */
export type CreateExtensionFailure =
  | {
      readonly ok: false;
      readonly reason: "invalid" | "unavailable";
      readonly errors: readonly CreateExtensionFieldError[];
    }
  // `not_found` を分けて置く。呼び出し側が先に扱ったとき、残りの型が絞られるようにするため。
  | { readonly ok: false; readonly reason: "not_found" }
  | { readonly ok: false; readonly reason: "occupied" }
  | {
      readonly ok: false;
      readonly reason:
        | "unconfirmed"
        | "template_unreadable"
        | "git_identity_unusable"
        | "factory_held"
        | "network"
        | "server";
    }
  | {
      readonly ok: false;
      readonly reason: "rate_limited";
      readonly limit: number;
    }
  | {
      readonly ok: false;
      readonly reason: "not_linked";
      readonly fullName: string;
      readonly templatePushed: boolean;
    };

/**
 * プロダクトに、新しい非公開のリポジトリを、ひな形つきで作って結ぶ。失敗しても例外は投げず、理由を返す。
 *
 * サーバーが gh でリポジトリを作り、ひな形を push して、結ぶ。数秒から数十秒かかることがある。
 * 作ったリポジトリは、失敗でも消えない。
 *
 * @param productId プロダクトの ID。
 * @param body 作るリポジトリの名前。`name` か `owner/name`。形の確かめは、サーバーが行う。
 * @returns 作って結んだ名前と、ひな形を push できたか。失敗なら、その理由。
 */
export async function createExtensionRepository(
  productId: string,
  body: { readonly name: string },
): Promise<
  | {
      readonly ok: true;
      readonly fullName: string;
      readonly templatePushed: boolean;
    }
  | CreateExtensionFailure
> {
  const response = await products[":id"].extension.repository
    .$post({ param: { id: encodeURIComponent(productId) }, json: body })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 201) {
    const payload = await response.json().catch(() => undefined);
    return payload === undefined
      ? { ok: false, reason: "server" }
      : {
          ok: true,
          fullName: payload.fullName,
          templatePushed: payload.templatePushed,
        };
  }
  if (response.status === 400) return readFieldErrors(response);
  if (response.status === 503) {
    // 503 は3つある。gh で問い合わせられなかったとき(欄のエラー)と、同梱のひな形を読めないときと、
    // 利用者の git の名前とメールアドレスが使えないとき(どちらも `code`)。
    const payload = await response.json().catch(() => undefined);
    if (payload === undefined) return { ok: false, reason: "server" };
    if ("code" in payload) {
      return { ok: false, reason: reasonOfServerCode(payload.code) };
    }
    return Array.isArray(payload.errors)
      ? { ok: false, reason: "unavailable", errors: payload.errors }
      : { ok: false, reason: "server" };
  }
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 409) {
    const payload = await response.json().catch(() => undefined);
    if (payload?.code === "extension_occupied") {
      return { ok: false, reason: "occupied" };
    }
    if (payload?.code === "factory_held") {
      return { ok: false, reason: "factory_held" };
    }
    return payload?.code === "created_not_linked"
      ? {
          ok: false,
          reason: "not_linked",
          fullName: payload.fullName,
          templatePushed: payload.templatePushed,
        }
      : { ok: false, reason: "server" };
  }
  if (response.status === 429) {
    const payload = await response.json().catch(() => undefined);
    return payload === undefined
      ? { ok: false, reason: "server" }
      : { ok: false, reason: "rate_limited", limit: payload.limit };
  }
  if (response.status === 502) return { ok: false, reason: "unconfirmed" };
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

type ScheduledChecksRoute = (typeof products)[":id"]["scheduled-checks"];

/** 定期の確認の行。登録(コマンドと頼み)、人が決めた流し方、2つを突き合わせた状態を持つ。 */
export type ScheduledCheckRow = InferResponseType<
  ScheduledChecksRoute["$get"],
  200
>["items"][number];

/** 定期の確認を流す間隔と時刻。 */
export type ScheduledCheckSchedule = NonNullable<
  ScheduledCheckRow["setting"]
>["schedule"];

/**
 * プロダクトのリポジトリの、定期の確認の行を読む。
 *
 * サーバーが最後に読んだ設定のファイルから作る。ファイルは読み直さない(`refreshScheduledChecks`)。
 *
 * @param id プロダクトの ID。URL から来た値で、UUID の形とは限らない。
 * @returns 行の並び。ない ID と、消したプロダクトなら undefined。
 * @throws 通信に失敗したときと、200 と 404 以外の応答のとき。
 */
export async function fetchScheduledChecks(
  id: string,
): Promise<readonly ScheduledCheckRow[] | undefined> {
  const response = await sendRequest(() =>
    products[":id"]["scheduled-checks"].$get({
      param: { id: encodeURIComponent(id) },
    }),
  );
  // RPC の型には 200 と 404 しかないが、500 も届きうる。絞り込む前に数値として取っておく。
  const status: number = response.status;
  if (response.status === 200) return (await response.json()).items;
  if (response.status === 404) return undefined;
  throw new RequestFailure(`Failed to load the scheduled checks: ${status}`);
}

type AllScheduledChecksRoute = (typeof api)["scheduled-checks"];

/** すべてのプロダクトの一覧に並べる、定期の確認の行。どのプロダクトのものかを添える。 */
export type ProductScheduledCheckRow = InferResponseType<
  AllScheduledChecksRoute["$get"],
  200
>["items"][number];

/**
 * 消していないすべてのプロダクトの、定期の確認の行を読む。
 *
 * サーバーが最後に読んだ設定のファイルから作る。ファイルは読み直さない(`refreshScheduledChecks`)。
 *
 * @returns 行の並び。プロダクト、リポジトリ、ファイルに書いた順。
 * @throws 通信に失敗したときと、200 以外の応答のとき。
 */
export async function fetchAllScheduledChecks(): Promise<
  readonly ProductScheduledCheckRow[]
> {
  const response = await sendRequest(() => api["scheduled-checks"].$get());
  // RPC の型には 200 しかないが、500 も届きうる。絞り込む前に数値として取っておく。
  const status: number = response.status;
  if (status !== 200) {
    throw new RequestFailure(`Failed to load the scheduled checks: ${status}`);
  }
  return (await response.json()).items;
}

/**
 * プロダクトのリポジトリの設定のファイルを、その場で読み直させる。失敗しても例外は投げず、理由を返す。
 *
 * 結果は、行を読み直して受け取る。数秒かかることがある。
 *
 * @param productId プロダクトの ID。
 * @returns 成功か、失敗の理由。ファイルを読めないリポジトリがあっても成功で、行がその理由を出す。
 */
export async function refreshScheduledChecks(
  productId: string,
): Promise<{ readonly ok: true } | RecheckFailure> {
  const response = await products[":id"]["scheduled-checks"].refresh
    .$post({ param: { id: encodeURIComponent(productId) }, json: {} })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 503) {
    const payload = await response.json().catch(() => undefined);
    return payload === undefined
      ? { ok: false, reason: "server" }
      : { ok: false, reason: "gh", code: payload.code };
  }
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

// 流し方の保存が断られうる 409 の理由。409 の型は、すべての操作の理由を持つので、ここで絞る。
const SAVE_REFUSALS = [
  "command_changed",
  "not_in_config",
  "config_unreadable",
  "scheduled_elsewhere",
] as const satisfies readonly InferResponseType<
  ScheduledChecksRoute["$put"],
  409
>["reason"][];

/** 定期の確認の流し方を保存できなかった理由。`invalid` は、値の範囲の誤り。`gh` は、設定のファイルを確かめる前に、gh で問い合わせられなかったこと。 */
export type SaveScheduledCheckFailure =
  | {
      readonly ok: false;
      readonly reason: (typeof SAVE_REFUSALS)[number] | "invalid";
    }
  | RecheckFailure;

/** 定期の確認の流し方を保存した結果。 */
export type SaveScheduledCheckResult =
  { readonly ok: true } | SaveScheduledCheckFailure;

/**
 * 定期の確認の流し方を保存する。失敗しても例外は投げず、理由を返す。
 *
 * `command` を認めたことになる。今の設定のファイルのコマンドと違えば、`command_changed` で断られる。
 *
 * @param productId プロダクトの ID。
 * @param body 流し方。`command` には、画面が見せたコマンドの全文を渡す。
 * @returns 成功か、失敗の理由。
 */
export async function saveScheduledCheck(
  productId: string,
  body: {
    readonly repositoryId: string;
    readonly name: string;
    readonly command: string;
    readonly enabled: boolean;
    readonly schedule: ScheduledCheckSchedule;
    readonly passGhLogin: boolean;
  },
): Promise<SaveScheduledCheckResult> {
  const response = await products[":id"]["scheduled-checks"]
    .$put({ param: { id: encodeURIComponent(productId) }, json: body })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 400) return { ok: false, reason: "invalid" };
  if (response.status === 409) {
    const payload = await response.json().catch(() => undefined);
    const reason = SAVE_REFUSALS.find((known) => known === payload?.reason);
    return { ok: false, reason: reason ?? "server" };
  }
  if (response.status === 503) {
    const payload = await response.json().catch(() => undefined);
    return payload === undefined
      ? { ok: false, reason: "server" }
      : { ok: false, reason: "gh", code: payload.code };
  }
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

// すぐに流す頼みが断られうる 409 の理由。409 の型は、すべての操作の理由を持つので、ここで絞る。
const RUN_REFUSALS = [
  "not_scheduled",
  "command_changed",
  "not_in_config",
  "config_unreadable",
  "previous_item_open",
] as const satisfies readonly InferResponseType<
  ScheduledChecksRoute[":checkId"]["run"]["$post"],
  409
>["reason"][];

/** 定期の確認を、すぐに流せなかった理由。 */
export type RunScheduledCheckFailure = {
  readonly ok: false;
  readonly reason:
    (typeof RUN_REFUSALS)[number] | "not_found" | "network" | "server";
};

/**
 * 定期の確認を、次の時刻を待たずに流すよう頼む。失敗しても例外は投げず、理由を返す。
 *
 * 流し終わるのは待たない。結果は、行を読み直して受け取る。
 *
 * @param productId プロダクトの ID。
 * @param checkId 流し方の ID。
 * @returns 頼みを受けたか、断られた理由。
 */
export async function runScheduledCheck(
  productId: string,
  checkId: string,
): Promise<{ readonly ok: true } | RunScheduledCheckFailure> {
  const response = await products[":id"]["scheduled-checks"][":checkId"].run
    .$post({
      param: {
        id: encodeURIComponent(productId),
        checkId: encodeURIComponent(checkId),
      },
      json: {},
    })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 409) {
    const payload = await response.json().catch(() => undefined);
    const reason = RUN_REFUSALS.find((known) => known === payload?.reason);
    return { ok: false, reason: reason ?? "server" };
  }
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

/**
 * 定期の確認の流し方を消す。登録は、設定のファイルに残る。失敗しても例外は投げず、理由を返す。
 *
 * @param productId プロダクトの ID。
 * @param checkId 流し方の ID。
 * @returns 成功か、失敗の理由。
 */
export async function deleteScheduledCheck(
  productId: string,
  checkId: string,
): Promise<ActionResult> {
  const response = await products[":id"]["scheduled-checks"][":checkId"]
    .$delete({
      param: {
        id: encodeURIComponent(productId),
        checkId: encodeURIComponent(checkId),
      },
    })
    .catch(() => undefined);
  return toActionResult(response);
}
