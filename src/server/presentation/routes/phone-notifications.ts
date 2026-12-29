import { Hono } from "hono";
import type { BlankEnv, ExtractSchema, MergeSchemaPath } from "hono/types";

import type { PhonePush } from "@/server/application/phone-push";
import { jsonBody } from "@/server/presentation/routes/validators";
import { phoneNotificationsBody } from "@/server/presentation/schemas/phones";

/** 鍵の確かめを通った要求が持つ、登録したデバイスの ID と、その鍵。 */
export type PhoneEnv = { Variables: { phoneId: string; phoneKey: string } };

/**
 * 登録したデバイスが、自分の通知を入れ、切るルート。デバイスの入口だけが、鍵の確かめより後に載せる。
 *
 * どのデバイスかは、鍵から決める。本文では受けないので、ほかのデバイスの通知は変えられない。
 *
 * @param push デバイスへの通知。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createPhoneApi` が束ねる。
 */
export function phoneNotificationRoutes(
  push: Pick<PhonePush, "publicKey" | "subscribe" | "unsubscribe">,
) {
  return new Hono<PhoneEnv>()
    .get("/phone/notifications", (c) =>
      c.json({ publicKey: push.publicKey() }, 200),
    )
    .put(
      "/phone/notifications",
      jsonBody(phoneNotificationsBody),
      async (c) => {
        const { trial, ...target } = c.req.valid("json");
        const delivered = await push.subscribe(c.get("phoneId"), target, {
          trial,
        });
        return c.json({ delivered }, 200);
      },
    )
    .delete("/phone/notifications", (c) => {
      push.unsubscribe(c.get("phoneId"));
      return c.body(null, 204);
    });
}

/** 上のルートの、Hono RPC の型。登録したデバイスの画面だけが使う。 */
export type PhoneNotificationsAppType = Hono<
  BlankEnv,
  MergeSchemaPath<
    ExtractSchema<ReturnType<typeof phoneNotificationRoutes>>,
    "/api"
  >,
  "/api"
>;
