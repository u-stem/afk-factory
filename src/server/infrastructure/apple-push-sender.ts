import { z } from "zod";

import type {
  PhonePushMessage,
  PhonePushSender,
  PhonePushTarget,
} from "@/server/application/ports/phone-push-sender";
import {
  isPushEndpoint,
  PHONE_PUSH_TTL_SECONDS,
} from "@/server/domain/phone-push";
import type { PushIdentity } from "@/server/infrastructure/push-identity";
import { encryptPush } from "@/server/infrastructure/web-push-encryption";

/** HTTP を送る関数。本物は `fetch`、テストでは偽物を渡す。 */
type PushTransport = (input: string, init: RequestInit) => Promise<Response>;

// デバイスが、プログラムを動かさずに通知を出せる形の印(Declarative Web Push)。
const DECLARATIVE = 8030;

// 題と本文の長さの上限(文字)。Apple が受ける本文は4KBまでである。通知に見えるのは数行なので、切っても困らない。
const TEXT_LIMIT = 200;

// Apple の答えの、断った理由。決まった英語の名前だけを読む。
const refusal = z.object({ reason: z.string().regex(/^[A-Za-z]{1,64}$/) });

// 送り先がもうないことを表す答え。ほかの失敗は、間を空けて送り直す。
const GONE: ReadonlySet<number> = new Set([404, 410]);

function shorten(text: string): string {
  const letters = Array.from(text);
  return letters.length <= TEXT_LIMIT
    ? text
    : `${letters.slice(0, TEXT_LIMIT - 1).join("")}…`;
}

const payloadOf = ({ title, body, tag, url }: PhonePushMessage) =>
  JSON.stringify({
    web_push: DECLARATIVE,
    notification: {
      title: shorten(title),
      body: shorten(body),
      navigate: url,
      tag,
      lang: "ja",
    },
  });

// 本文を暗号にする。送り先の鍵が使えなければ undefined。
function encrypted(
  target: PhonePushTarget,
  message: PhonePushMessage,
): Buffer | undefined {
  try {
    return encryptPush(payloadOf(message), target);
  } catch {
    return undefined;
  }
}

async function reasonOf(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => undefined);
  const read = refusal.safeParse(body);
  return read.success
    ? `${response.status} ${read.data.reason}`
    : String(response.status);
}

/**
 * Apple の配信を通してデバイスに通知を送る `PhonePushSender` を作る。
 *
 * つなぐのは、Apple の配信の住所(`isPushEndpoint`)だけである。転送はたどらない。
 * 送り先は、デバイスを指す値なので、失敗の理由にも書かない。
 *
 * @param options `identity` は、この Mac の名乗り。初めて使うときに読む。
 *   `timeoutMs` は、1通を送り終えるまでの時間の上限(ミリ秒)。`transport` の既定は `fetch`。
 * @returns 送る口。
 */
export function createApplePushSender(options: {
  readonly identity: () => PushIdentity;
  readonly timeoutMs: number;
  readonly transport?: PushTransport;
}): PhonePushSender {
  const transport: PushTransport =
    options.transport ?? ((input, init) => fetch(input, init));

  return {
    publicKey: () => options.identity().publicKey,
    async send(target, message) {
      const { endpoint } = target;
      const body = isPushEndpoint(endpoint)
        ? encrypted(target, message)
        : undefined;
      if (body === undefined) return { kind: "gone" };
      let reason = "no key of this Mac";
      try {
        const authorization = options.identity().authorization(endpoint);
        reason = "unreachable";
        // 確かめた形(`isPushEndpoint`)のまま送る。
        const response = await transport(new URL(endpoint).href, {
          method: "POST",
          headers: {
            Authorization: authorization,
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            TTL: String(PHONE_PUSH_TTL_SECONDS),
            Urgency: "high",
          },
          body: new Uint8Array(body),
          redirect: "manual",
          signal: AbortSignal.timeout(options.timeoutMs),
        });
        if (!response.ok && !GONE.has(response.status)) {
          return { kind: "failed", reason: await reasonOf(response) };
        }
        await response.body?.cancel();
        return { kind: response.ok ? "sent" : "gone" };
      } catch {
        return { kind: "failed", reason };
      }
    },
  };
}
