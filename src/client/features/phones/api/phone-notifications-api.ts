import { createApiClient } from "@/client/lib/api-client";
import { settle } from "@/client/lib/api-result";
import type { PhoneNotificationsAppType } from "@/server/presentation/routes/phone-notifications";
import { noBody } from "@/shared/response-reading";

// 画面を開くたびに送り先を届け直すので、変えた回数に数えると、前に読めた内容がそのたびに使えなくなる。
const notifications = createApiClient<PhoneNotificationsAppType>({
  uncounted: true,
}).api.phone.notifications;

// Mac がスリープしていると、答えが来ないまま待ち続ける。待っている間は入切を受けないので、短く区切る。
const TIMEOUT_MS = 10 * 1000;

const limited = () => ({ init: { signal: AbortSignal.timeout(TIMEOUT_MS) } });

/** このデバイスの、通知の送り先。ブラウザが作る。 */
export type PushTarget = {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
};

/**
 * 送り先を届けた結果。
 *
 * `undelivered` は、試しの通知を、Apple が受け取らなかったこと。`refused` は、Mac が、この送り先を受けなかったこと。
 */
export type SaveTargetResult = "ok" | "undelivered" | "refused" | "unreachable";

/**
 * 通知を入れるのに要る、Mac の公開鍵を読む。失敗しても例外は投げない。
 *
 * @returns 公開鍵(base64url)。読めなければ null。
 */
export async function fetchPushKey(): Promise<string | null> {
  const result = await settle(notifications.$get({}, limited()), {
    200: ({ publicKey }) => ({ ok: true, publicKey }) as const,
  });
  return result.ok ? result.publicKey : null;
}

/**
 * このデバイスの送り先を、Mac に届ける。失敗しても例外は投げない。
 *
 * @param target 送り先。
 * @param trial 届くかを見てもらう通知を、すぐに1つ送ってもらうか。
 * @returns 届けた結果。試しの通知を頼まなければ、`undelivered` にはならない。
 */
export async function savePushTarget(
  target: PushTarget,
  trial: boolean,
): Promise<SaveTargetResult> {
  const result = await settle(
    notifications.$put({ json: { ...target, trial } }, limited()),
    {
      200: ({ delivered }) => ({ ok: true, delivered }) as const,
      400: noBody({ ok: false, reason: "refused" } as const),
    },
  );
  if (result.ok) return result.delivered ? "ok" : "undelivered";
  return result.reason === "refused" ? "refused" : "unreachable";
}

/** このデバイスの送り先を、Mac から消す。失敗しても例外は投げない。消せなくても、送り先が使えなくなれば、Mac が消す。 */
export async function clearPushTarget(): Promise<void> {
  await notifications.$delete({}, limited()).catch(() => undefined);
}
