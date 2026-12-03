import { hc, type InferResponseType } from "hono/client";

import {
  type ActionResult,
  readFieldErrors,
  toActionResult,
} from "@/client/lib/api-result";
import type { AppType } from "@/server/presentation/api";

// 同じオリジンの API を呼ぶ。`/api/github-owners` のような、オリジンからのパスになる。
const githubOwners = hc<AppType>("/").api["github-owners"];

/** 登録した owner の一覧(登録した順)と、登録できる数の上限。 */
export type GithubOwnerList = InferResponseType<typeof githubOwners.$get, 200>;

/** 登録した owner。`createdAt` は、「元に戻す」で元の位置に戻すために送り返す。 */
export type GithubOwnerSummary = GithubOwnerList["items"][number];

/** owner の欄のエラー。追加と元に戻すの API が 400 と 409 で返す。 */
export type GithubOwnerFieldError = InferResponseType<
  typeof githubOwners.$post,
  400
>["errors"][number];

/**
 * owner の保存(追加と元に戻す)の失敗。
 *
 * `invalid` は欄のエラー(400 と 409)、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type GithubOwnerSaveFailure =
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly GithubOwnerFieldError[];
    }
  | { readonly ok: false; readonly reason: "network" | "server" };

/**
 * 登録した GitHub の owner を読む。
 *
 * @returns 登録した順の owner と、上限。
 * @throws 通信に失敗したときと、200 以外の応答のとき。設定の画面の loader は、エラーの画面にする。
 *   プロダクトの設定の画面の loader は、owner がないものとして扱う。
 */
export async function fetchGithubOwners(): Promise<GithubOwnerList> {
  const response = await githubOwners.$get();
  // RPC の型には 200 しかないが、500 も届きうる。型で絞り込まれないよう、数値として比べる。
  const status: number = response.status;
  if (status !== 200) {
    throw new Error(`Failed to load GitHub owners: ${status}`);
  }
  return response.json();
}

/**
 * GitHub の owner を登録する。失敗しても例外は投げず、理由を返す。入力欄が、入力を残したまま理由を出すため。
 *
 * @param body 送る名前。前後の空白は、サーバーが除く。
 * @returns 登録した owner の ID か、失敗の理由。
 */
export async function addGithubOwner(body: {
  readonly name: string;
}): Promise<
  { readonly ok: true; readonly id: string } | GithubOwnerSaveFailure
> {
  // fetch が投げるのは、通信そのものが失敗したときだけである。
  const response = await githubOwners
    .$post({ json: body })
    .catch(() => undefined);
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
 * GitHub の owner を外す。失敗しても例外は投げず、理由を返す。
 *
 * @param id owner の ID。
 * @returns 成功か、失敗の理由。
 */
export async function removeGithubOwner(id: string): Promise<ActionResult> {
  const response = await githubOwners[":id"]
    .$delete({ param: { id: encodeURIComponent(id) } })
    .catch(() => undefined);
  return toActionResult(response);
}

/**
 * 外した owner を、外す前の登録の時刻で登録し直す。失敗しても例外は投げない。
 *
 * @param owner 外す前の名前と登録の時刻(一覧の API が返した値)。
 * @returns 成功か、失敗の理由。
 */
export async function restoreGithubOwner(owner: {
  readonly name: string;
  readonly createdAt: string;
}): Promise<{ readonly ok: true } | GithubOwnerSaveFailure> {
  const response = await githubOwners.restore
    .$post({ json: { name: owner.name, createdAt: owner.createdAt } })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 400 || response.status === 409) {
    return readFieldErrors(response);
  }
  return { ok: false, reason: "server" };
}
