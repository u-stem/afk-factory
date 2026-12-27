import { z } from "zod";

// サーバーが作る値は43文字までで、名前は `PHONE_NAME_LIMIT` で切る。上限は、大きい値を断るためだけにある。
const VALUE_MAX_LENGTH = 128;

/** スマホが登録を求める要求の本文。 */
export const phoneAskBody = z.object({
  name: z.string().max(VALUE_MAX_LENGTH),
});

/** 許可されたかを聞く要求の本文。秘密の値を URL に載せないよう、本文で受ける。 */
export const phoneCollectBody = z.object({
  id: z.string().min(1).max(VALUE_MAX_LENGTH),
  secret: z.string().min(1).max(VALUE_MAX_LENGTH),
});

/** スマホから変えられる設定。自動進行の入切だけである。ほかの項目があれば断る。 */
export const phoneSettingsBody = z.strictObject({ autoRun: z.boolean() });
