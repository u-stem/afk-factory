import { Hono } from "hono";
import type { BlankEnv, ExtractSchema, MergeSchemaPath } from "hono/types";

import type { PhoneRegistration } from "@/server/application/phone-registration";
import { jsonBody } from "@/server/presentation/routes/validators";
import {
  phoneAskBody,
  phoneCollectBody,
} from "@/server/presentation/schemas/phones";

// 秘密の値と鍵の入った答えを、ブラウザにも途中にも残さない。
const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * まだ鍵を持たないデバイスが呼ぶ、2つのルート。デバイスの入口だけが、鍵の確かめより前に載せる。
 *
 * @param registration 登録の受け付け。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createPhoneApi` が束ねる。
 */
export function phoneSignInRoutes(
  registration: Pick<PhoneRegistration, "ask" | "collect">,
) {
  return new Hono()
    .post("/phone/requests", jsonBody(phoneAskBody), (c) => {
      const asked = registration.ask(c.req.valid("json").name);
      if (asked.kind === "waiting") {
        const { id, secret, number } = asked;
        return c.json({ id, secret, number }, 201, NO_STORE);
      }
      return c.json({ error: asked.kind }, 409);
    })
    .post("/phone/key", jsonBody(phoneCollectBody), (c) => {
      const { id, secret } = c.req.valid("json");
      const collected = registration.collect(id, secret);
      switch (collected.kind) {
        case "ok":
          return c.json({ key: collected.key }, 200, NO_STORE);
        case "waiting":
          return c.json({ key: null }, 200, NO_STORE);
        case "invalid":
          return c.json({ error: "Invalid Request" }, 400);
      }
    });
}

/**
 * 上の2つのルートの、Hono RPC の型。デバイスの登録の画面だけが使う。ほかの操作は、Mac の画面と同じ `AppType` で呼ぶ。
 */
export type PhoneSignInAppType = Hono<
  BlankEnv,
  MergeSchemaPath<ExtractSchema<ReturnType<typeof phoneSignInRoutes>>, "/api">,
  "/api"
>;
