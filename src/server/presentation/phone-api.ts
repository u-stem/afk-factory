import { Hono } from "hono";

import type { InFlightWork } from "@/server/application/in-flight-work";
import type { PhoneAccess } from "@/server/application/phone-access";
import type { PhoneRegistration } from "@/server/application/phone-registration";
import { accessKeyGuard } from "@/server/presentation/access-key-guard";
import { apiErrorHandler, createApi } from "@/server/presentation/api";
import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import { bearerToken } from "@/server/presentation/bearer-token";
import {
  type LogEntryError,
  writeEntryError,
} from "@/server/presentation/entry-error";
import { type PhoneEntry, phoneGuard } from "@/server/presentation/phone-guard";
import { PHONE_ROUTES } from "@/server/presentation/phone-routes";
import type { PhoneStreams } from "@/server/presentation/phone-streams";
import { NOT_FOUND } from "@/server/presentation/responses/errors";
import { jsonBody } from "@/server/presentation/routes/validators";
import {
  phoneAskBody,
  phoneCollectBody,
  phoneSettingsBody,
} from "@/server/presentation/schemas/phones";

type PhoneApiOptions = {
  /** 今の入口の相手。開いていなければ null。 */
  readonly entry: () => PhoneEntry | null;
  readonly access: PhoneAccess;
  readonly registration: Pick<PhoneRegistration, "ask" | "collect">;
  /** この端末の登録を消す。流れている答えも切る。 */
  readonly remove: (id: string) => void;
  readonly streams: Pick<PhoneStreams, "follow">;
  readonly liftIdleTimeout?: (request: Request) => void;
  readonly inFlight?: Pick<InFlightWork, "begin">;
  readonly logError?: LogEntryError;
};

// 鍵の入った答えを、ブラウザにも途中にも残さない。
const NO_STORE = { "Cache-Control": "no-store" } as const;

const API_PREFIX = "/api";

/**
 * スマホの入口の、`/api` の下のアプリを作る。
 *
 * Mac の画面の API(`createApi`)を中に持ち、`PHONE_ROUTES` にある操作だけを渡す。ほかの操作は、鍵があっても 404 になる。
 * 中の API にも同じ検査と鍵の確かめを掛け、この外側の表だけに頼らない。
 *
 * 鍵の確かめの外にあるのは、登録を求める操作と、許可されたかを聞く操作の2つだけである。
 *
 * @param useCases 中の API の各ルートが呼ぶユースケース。
 * @returns スマホの待ち受けの `/api` から `fetch` を呼ぶアプリ。
 */
export function createPhoneApi(
  useCases: ApiUseCases,
  options: PhoneApiOptions,
) {
  const { access, registration, streams } = options;
  const guard = phoneGuard(options.entry);
  const authorize = (key: string) => access(key) !== null;
  const phoneOf = (request: Request): string | null => {
    const key = bearerToken(request.headers.get("Authorization") ?? undefined);
    return key === null ? null : access(key);
  };
  const inner = createApi(useCases, { ...options, guard, authorize });

  const app = new Hono().basePath(API_PREFIX);
  app.use(guard);
  app.notFound((c) => c.json(NOT_FOUND, 404));
  app.onError(apiErrorHandler(options.logError ?? writeEntryError));

  app.post("/phone/requests", jsonBody(phoneAskBody), (c) => {
    const asked = registration.ask(c.req.valid("json").name);
    if (asked.kind === "waiting") {
      const { id, secret, number } = asked;
      return c.json({ id, secret, number }, 201, NO_STORE);
    }
    return c.json({ error: asked.kind }, 409);
  });
  app.post("/phone/key", jsonBody(phoneCollectBody), (c) => {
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

  app.use(accessKeyGuard(authorize));

  const forward = async (request: Request): Promise<Response> => {
    const id = phoneOf(request);
    const response = await inner.fetch(request);
    return id === null ? response : streams.follow(id, response);
  };

  app.delete("/phone", (c) => {
    const id = phoneOf(c.req.raw);
    if (id !== null) options.remove(id);
    return c.body(null, 204);
  });
  app.patch("/factory/settings", jsonBody(phoneSettingsBody), (c) => {
    // 確かめるために本文を読み終えたので、確かめた値から組み直す。長さは、組み直した本文に合わせる。
    const headers = new Headers(c.req.raw.headers);
    headers.delete("Content-Length");
    const body = JSON.stringify(c.req.valid("json"));
    return forward(
      new Request(c.req.raw.url, { method: "PATCH", headers, body }),
    );
  });
  // 中の API の並びのまま、出さない操作も足して、ここで 404 にする。
  // 出す操作だけを足すと、`/work-items/:id` のような形が、後から足した `/work-items/<名前>` まで通してしまう。
  for (const route of inner.routes) {
    if (route.method === "ALL") continue;
    const path = route.path.slice(API_PREFIX.length);
    const shown = PHONE_ROUTES.has(`${route.method} ${path}`);
    app.on(route.method, [path], async (c) =>
      shown ? forward(c.req.raw) : c.json(NOT_FOUND, 404),
    );
  }
  return app;
}
