import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { BlankEnv, ExtractSchema, MergeSchemaPath } from "hono/types";

import type { PhoneAccess } from "@/server/application/phone-access";
import { PHONE_HANDOVER_MS } from "@/server/domain/phone";
import type { PhoneEnv } from "@/server/presentation/routes/phone-notifications";
import { jsonBody } from "@/server/presentation/routes/validators";
import { emptyBody } from "@/server/presentation/schemas/common";

const COOKIE = "phone-handover";
const PATH = "/phone/handover";

// 送る先を、下の経路だけに絞る。cookie はポートを分けないので、同じ名前の別のポートに載せたアプリへも送られるためである。
// `__Host-` は、すべてのパスへ送る cookie にしか付けられないので、`__Secure-` を使う。
const SCOPE = { prefix: "secure", path: `/api${PATH}` } as const;

/**
 * 登録したデバイスが、ホーム画面に足すアプリへ、鍵を引き継ぐ用意をするルート。デバイスの入口だけが、鍵の確かめより後に載せる。
 *
 * iPhone は、ホーム画面に足すときに、Safari の cookie だけをアプリへ写す(iOS 17.2 から)。画面が鍵を残す `localStorage` は写さない。
 * そのため、要求が持ってきた鍵を、画面のコードから読めない cookie にして返す。
 *
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createPhoneApi` が束ねる。
 */
export function phoneHandoverOfferRoutes() {
  return new Hono<PhoneEnv>().put(PATH, jsonBody(emptyBody), (c) => {
    setCookie(c, COOKIE, c.get("phoneKey"), {
      ...SCOPE,
      httpOnly: true,
      sameSite: "Strict",
      maxAge: PHONE_HANDOVER_MS / 1000,
    });
    return c.body(null, 204);
  });
}

/**
 * 足したばかりのアプリが、写された cookie から鍵を受け取るルート。デバイスの入口だけが、鍵の確かめより前に載せる。
 *
 * cookie を鍵として使えるのは、ここだけである。ほかの操作は、これまでどおり `Authorization` の鍵だけを見る。
 * 使えても使えなくても、cookie は消す。
 *
 * @param access 鍵の確かめ。登録を外したデバイスの鍵は、渡さない。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createPhoneApi` が束ねる。
 */
export function phoneHandoverRoutes(access: PhoneAccess) {
  return new Hono().post(PATH, jsonBody(emptyBody), (c) => {
    const key = getCookie(c, COOKIE, SCOPE.prefix);
    if (key !== undefined) deleteCookie(c, COOKIE, SCOPE);
    const valid = key !== undefined && access(key) !== null;
    return c.json({ key: valid ? key : null }, 200, {
      "Cache-Control": "no-store",
    });
  });
}

/** 上の2つのルートの、Hono RPC の型。デバイスの画面だけが使う。 */
export type PhoneHandoverAppType = Hono<
  BlankEnv,
  MergeSchemaPath<
    ExtractSchema<ReturnType<typeof phoneHandoverOfferRoutes>> &
      ExtractSchema<ReturnType<typeof phoneHandoverRoutes>>,
    "/api"
  >,
  "/api"
>;
