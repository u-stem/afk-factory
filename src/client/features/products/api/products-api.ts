import { hc, type InferRequestType, type InferResponseType } from "hono/client";

import {
  type ActionResult,
  readFieldErrors,
  toActionResult,
} from "@/client/lib/api-result";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import type { ProductSummary } from "@/shared/api-types";

// 同じオリジンの API を呼ぶ。`/api/products` のような、オリジンからのパスになる。
const products = hc<AppType>("/").api.products;
const github = hc<AppType>("/").api.github;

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

/** CI の状態で見つかったものの1件。`kind` で種類を見分ける。 */
export type CiFinding = RepositorySummary["ci"]["findings"][number];

type CiCheckRoute =
  (typeof products)[":id"]["repositories"][":repositoryId"]["ci-check"];

/**
 * 「確かめ直す」(CI とリポジトリ)が確かめ直せなかった理由。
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
      readonly code: InferResponseType<CiCheckRoute["$post"], 503>["code"];
    };

/**
 * リポジトリの CI を、その場で GitHub で確かめ直させる。失敗しても例外は投げず、理由を返す。
 *
 * 新しい状態は、プロダクトを読み直して受け取る。数秒かかることがある。
 *
 * @param productId プロダクトの ID。
 * @param repositoryId リポジトリの行の ID。
 * @returns 成功か、失敗の理由。
 */
export async function recheckCiExposure(
  productId: string,
  repositoryId: string,
): Promise<{ readonly ok: true } | RecheckFailure> {
  const response = await products[":id"].repositories[":repositoryId"][
    "ci-check"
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
  if (response.status === 200) return { ok: true };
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

/**
 * CI の危険を受け入れられなかった理由。
 *
 * `stale` は、画面が見せた後に、見つかったものが替わったこと(409)。ほかは `recheckCiExposure` と同じ。
 */
type CiAcceptFailure =
  | { readonly ok: false; readonly reason: "stale" | "not_found" }
  | { readonly ok: false; readonly reason: "network" | "server" };

/** 受け入れのときに選ぶ進め方。`accept` は止めずに進める、`hold_ci_files` はワークフローの変更だけ止める。 */
export type CiChoice = InferRequestType<
  (typeof products)[":id"]["repositories"][":repositoryId"]["ci-acceptance"]["$post"]
>["json"]["choice"];

/**
 * 画面が見せた、CI で見つかったものを受け入れる。失敗しても例外は投げず、理由を返す。
 *
 * @param productId プロダクトの ID。
 * @param repositoryId リポジトリの行の ID。
 * @param findingsKey 画面が見せた、見つかったものの一覧の鍵(`ci.findingsKey`)。サーバーの記録と違えば、受け入れられない。
 * @param choice 選んだ進め方。
 * @returns 成功か、失敗の理由。
 */
export async function acceptCiExposure(
  productId: string,
  repositoryId: string,
  findingsKey: string,
  choice: CiChoice,
): Promise<{ readonly ok: true } | CiAcceptFailure> {
  const response = await products[":id"].repositories[":repositoryId"][
    "ci-acceptance"
  ]
    .$post({
      param: {
        id: encodeURIComponent(productId),
        repositoryId: encodeURIComponent(repositoryId),
      },
      json: { findingsKey, choice },
    })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 200) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 409) return { ok: false, reason: "stale" };
  // 本文の形の誤り(400)と、RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

/** リポジトリの準備の表示の値。`kind` で状態を見分ける。 */
export type PreparationSummary = NonNullable<RepositorySummary["preparation"]>;

/** 承認待ちの設定の案。理由と出どころは、エージェントが書いたもので、確かめていない。 */
export type DraftSummary = Extract<
  PreparationSummary,
  { kind: "awaiting_approval" }
>["draft"];

/** 承認待ちの試みが、確かめから承認待ちに戻った理由。 */
export type PreparationNotice = NonNullable<
  Extract<PreparationSummary, { kind: "awaiting_approval" }>["notice"]
>;

/** リポジトリの準備の操作が向ける、画面が見せた試みの ID と版。 */
export type ShownPreparation = {
  readonly preparationId: string;
  readonly version: number;
};

/**
 * リポジトリの準備の操作(作り直す、やめる、中止)の失敗。
 *
 * `stale` は、画面が見せた試みか版が、今の最新でないこと(409)。`invalid` は、本文の形をサーバーが受け付けなかったこと(400)。
 * ほかは `recheckCiExposure` と同じ。
 */
export type PreparationActionFailure = {
  readonly ok: false;
  readonly reason: "stale" | "not_found" | "invalid" | "network" | "server";
};

/** リポジトリの準備の操作。`draft` は試みのないリポジトリに案を作らせる、`redraft` は作り直させる、`dismiss` はやめる、`cancel` は確かめの順番待ちを中止する。 */
export type PreparationAction = "draft" | "redraft" | "dismiss" | "cancel";

// リポジトリの準備の操作の応答を、結果にする。どの操作も、204 が成功、409 が見せた状態との食い違いである。
function toPreparationResult(
  response: { readonly status: number } | undefined,
): { readonly ok: true } | PreparationActionFailure {
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 400) return { ok: false, reason: "invalid" };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 409) return { ok: false, reason: "stale" };
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

/**
 * 画面が見せた試みを、作り直させるか、やめるか、確かめの順番待ちを中止する。失敗しても例外は投げず、理由を返す。
 *
 * @param action 操作。
 * @param productId プロダクトの ID。
 * @param repositoryId リポジトリの行の ID。
 * @param shown 画面が見せた試みの ID と版。サーバーの最新と違えば、受け付けられない。
 * @returns 成功か、失敗の理由。
 */
export async function sendPreparationAction(
  action: Exclude<PreparationAction, "draft">,
  productId: string,
  repositoryId: string,
  shown: ShownPreparation,
): Promise<{ readonly ok: true } | PreparationActionFailure> {
  const response = await products[":id"].repositories[
    ":repositoryId"
  ].preparation[action]
    .$post({
      param: {
        id: encodeURIComponent(productId),
        repositoryId: encodeURIComponent(repositoryId),
      },
      json: shown,
    })
    .catch(() => undefined);
  return toPreparationResult(response);
}

/**
 * 試みのないリポジトリに、設定の案を作らせる。失敗しても例外は投げず、理由を返す。
 *
 * 見せた試みがないので、試みの ID と版は送らない。サーバーは、試みが足されていないことと、設定のファイルがないと分かっていることを確かめる。
 *
 * @param productId プロダクトの ID。
 * @param repositoryId リポジトリの行の ID。
 * @returns 成功か、失敗の理由。
 */
export async function requestPreparationDraft(
  productId: string,
  repositoryId: string,
): Promise<{ readonly ok: true } | PreparationActionFailure> {
  // requestGuard が POST に JSON の Content-Type を求めるので、空のオブジェクトを本文にする。
  const response = await products[":id"].repositories[
    ":repositoryId"
  ].preparation.draft
    .$post({
      param: {
        id: encodeURIComponent(productId),
        repositoryId: encodeURIComponent(repositoryId),
      },
      json: {},
    })
    .catch(() => undefined);
  return toPreparationResult(response);
}

const approveRoute =
  products[":id"].repositories[":repositoryId"].preparation.approve;

/** 承認する設定。`.afk-factory/config.json` の中身になる。 */
export type ApprovalConfig = InferRequestType<
  typeof approveRoute.$post
>["json"]["config"];

/**
 * 承認の失敗。`invalid` は、設定の形をサーバーが受け付けなかったこと(400)で、欄ごとの誤りを持つ。
 * 誤りの `field` は、本文の中の欄の位置(`config.checks.0.name` など)である。ほかは `PreparationActionFailure` と同じ。
 */
export type ApprovalFailure =
  | {
      readonly ok: false;
      readonly reason: "stale" | "not_found" | "network" | "server";
    }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly ApprovalFieldError[];
    };

/** 承認の欄の誤りの1件。`field` は本文の中の位置(`config.checks.2.name` など)。 */
export type ApprovalFieldError = InferResponseType<
  typeof approveRoute.$post,
  400
>["errors"][number];

/**
 * 画面が見せた設定の案を、人が直した設定で承認し、確かめの順番待ちにさせる。失敗しても例外は投げず、理由を返す。
 *
 * @param productId プロダクトの ID。
 * @param repositoryId リポジトリの行の ID。
 * @param shown 画面が見せた試みの ID と版。サーバーの最新と違えば、受け付けられない。
 * @param config 承認する設定。
 * @param claudeMd 案の `CLAUDE.md` を足すか。
 * @returns 成功か、失敗の理由。
 */
export async function approvePreparation(
  productId: string,
  repositoryId: string,
  shown: ShownPreparation,
  config: ApprovalConfig,
  claudeMd: boolean,
): Promise<{ readonly ok: true } | ApprovalFailure> {
  const response = await approveRoute
    .$post({
      param: {
        id: encodeURIComponent(productId),
        repositoryId: encodeURIComponent(repositoryId),
      },
      json: { ...shown, config, claudeMd },
    })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 400) return readFieldErrors(response);
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 409) return { ok: false, reason: "stale" };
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
 * サーバーは、10 分以内に読んだ一覧を覚えていれば、GitHub に問い合わせずにそれを返す。
 *
 * @param refresh 覚えた一覧を使わずに、読み直させるか。
 * @returns 一覧か、読めなかった理由。
 */
export async function fetchRepositoryCandidates(
  refresh: boolean,
): Promise<
  | { readonly ok: true; readonly list: RepositoryCandidateList }
  | CandidateListFailure
> {
  const response = await github.repositories
    .$get({ query: refresh ? { refresh: "1" } : {} })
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
