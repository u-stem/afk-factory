import {
  type NoExtraStatus,
  type ReadableResponse,
  readResponse,
  type StatusRules,
} from "@/shared/response-reading";

/**
 * 本文を読まない操作(削除と元に戻すなど)の結果。
 *
 * `network` は通信そのものの失敗、`server` は 204 と 404 以外の応答(500、403、415 など)を表す。
 */
export type ActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * 本文を読まない応答を、結果に直す。
 *
 * @param response 応答。通信に失敗したときは undefined。
 * @returns 204 なら成功、404 なら `not_found`、通信の失敗は `network`、ほかの状態は `server`。
 */
export function toActionResult(
  response: { readonly status: number } | undefined,
): ActionResult {
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

/**
 * 欄のエラーの本文(400 など)を、失敗の理由に直す。
 *
 * @param payload 本文。JSON として読めなかったときは undefined。
 * @returns 本文のエラーを持つ `invalid`。本文が読めないときと、`errors` の並びを持たないときは `server`。
 */
export function toFieldErrors<E>(
  // RPC の型は `errors` を約束するが、途中の代理などが別の本文(`null` など)を返すことがある。
  payload: { readonly errors?: readonly E[] } | null | undefined,
):
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly E[];
    }
  | { readonly ok: false; readonly reason: "server" } {
  const errors = payload?.errors;
  if (!Array.isArray(errors)) return { ok: false, reason: "server" };
  return { ok: false, reason: "invalid", errors };
}

/**
 * 欄のエラーの応答(400 など)を、失敗の理由に直す。
 *
 * @param response 本文に `errors` を持つ応答。
 * @returns `toFieldErrors` と同じ。本文が JSON として読めないときは `server`。
 */
export async function readFieldErrors<E>(response: {
  readonly json: () => Promise<{ readonly errors?: readonly E[] } | null>;
}) {
  return toFieldErrors(await response.json().catch(() => undefined));
}

const NETWORK = { ok: false, reason: "network" } as const;
const SERVER = { ok: false, reason: "server" } as const;

/**
 * 要求を送り、応答を状態ごとの表で結果に直す。失敗しても例外は投げない。
 *
 * @param call 送った要求。
 * @param rules 状態ごとの読み方(`shared/response-reading`)。ルートが返しうる状態を、すべて書く。
 * @returns 表の値。通信の失敗は `network`、表にない状態と、読めない本文は `server`。
 */
export async function settle<
  R extends ReadableResponse,
  Rules extends StatusRules<R, unknown> & NoExtraStatus<R, Rules>,
>(call: Promise<R>, rules: Rules) {
  const response = await call.catch(() => undefined);
  if (response === undefined) return NETWORK;
  const outcome = await readResponse(response, rules);
  return outcome.kind === "matched" ? outcome.value : SERVER;
}
