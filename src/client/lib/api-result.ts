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
 * 欄のエラーの応答(400 など)を、失敗の理由に直す。
 *
 * @param response 本文に `errors` を持つ応答。
 * @returns 本文のエラーを持つ `invalid`。本文が JSON として読めないときは `server`。
 */
export async function readFieldErrors<E>(response: {
  readonly json: () => Promise<{ readonly errors: readonly E[] }>;
}): Promise<
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly E[];
    }
  | { readonly ok: false; readonly reason: "server" }
> {
  const payload = await response.json().catch(() => undefined);
  if (payload === undefined) return { ok: false, reason: "server" };
  return { ok: false, reason: "invalid", errors: payload.errors };
}
