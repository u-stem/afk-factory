import type { InferResponseType } from "hono/client";

import { createApiClient } from "@/client/lib/api-client";
import { settle, toActionResult } from "@/client/lib/api-result";
import type { AppType } from "@/server/presentation/api";

const phones = createApiClient<AppType>().api.phones;

/** 登録したデバイスと、受け付けの様子と、Tailscale の様子。 */
export type PhonesView = InferResponseType<typeof phones.$get, 200>;

/**
 * デバイスの様子を読む。
 *
 * @returns 様子。読めなかったときは null。例外は投げない。
 */
export async function fetchPhones(): Promise<PhonesView | null> {
  const result = await settle(phones.$get(), {
    200: (view) => ({ ok: true, view }) as const,
  });
  return result.ok ? result.view : null;
}

// 本文を読まない操作を送る。失敗しても例外は投げない。
async function done(
  sent: Promise<{ readonly status: number }>,
): Promise<boolean> {
  return toActionResult(await sent.catch(() => undefined)).ok;
}

/** 登録の受け付けを始める。つながらない様子なら、始まらずに false になる。 */
export const startRegistration = (): Promise<boolean> =>
  done(phones.registration.$post({ json: {} }));

/** 登録の受け付けを終了する。 */
export const stopRegistration = (): Promise<boolean> =>
  done(phones.registration.$delete());

/** 待っている1台を許可する。もう待っていなければ false になる。 */
export const allowPhone = (id: string): Promise<boolean> =>
  done(
    phones.registration.requests[":id"].allow.$post({
      param: { id },
      json: {},
    }),
  );

/** 待っている1台を断る。 */
export const refusePhone = (id: string): Promise<boolean> =>
  done(phones.registration.requests[":id"].$delete({ param: { id } }));

/** 登録したデバイスを外す。 */
export const removePhone = (id: string): Promise<boolean> =>
  done(phones[":id"].$delete({ param: { id } }));
