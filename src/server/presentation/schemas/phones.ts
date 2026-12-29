import { z } from "zod";

import { isPushEndpoint } from "@/server/domain/phone-push";

// サーバーが作る値は43文字までで、名前は `PHONE_NAME_LIMIT` で切る。上限は、大きい値を断るためだけにある。
const VALUE_MAX_LENGTH = 128;

/** デバイスが登録を求める要求の本文。 */
export const phoneAskBody = z.object({
  name: z.string().max(VALUE_MAX_LENGTH),
});

/** 許可されたかを聞く要求の本文。秘密の値を URL に載せないよう、本文で受ける。 */
export const phoneCollectBody = z.object({
  id: z.string().min(1).max(VALUE_MAX_LENGTH),
  secret: z.string().min(1).max(VALUE_MAX_LENGTH),
});

/** デバイスから変えられる設定。自動進行の入切だけである。ほかの項目があれば断る。 */
export const phoneSettingsBody = z.strictObject({ autoRun: z.boolean() });

/**
 * デバイスの通知を入れる要求の本文。送り先と鍵は、デバイスのブラウザが作る。
 *
 * 鍵の長さは、公開鍵が65バイト、共有の値が16バイトを、base64url にしたものである。
 */
export const phoneNotificationsBody = z.strictObject({
  endpoint: z.string().refine(isPushEndpoint),
  p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
  auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  /** 届くかを見てもらう通知を、すぐに1つ送るか。 */
  trial: z.boolean(),
});
