import { Hono } from "hono";

import type { InFlightWork } from "@/server/application/in-flight-work";
import type { PhoneAccess } from "@/server/application/phone-access";
import type { PhonePush } from "@/server/application/phone-push";
import type { PhoneRegistration } from "@/server/application/phone-registration";
import { unauthorized } from "@/server/presentation/access-key-guard";
import { apiErrorHandler, createApi } from "@/server/presentation/api";
import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import { bearerToken } from "@/server/presentation/bearer-token";
import type { LogEntryError } from "@/server/presentation/entry-error";
import { type PhoneEntry, phoneGuard } from "@/server/presentation/phone-guard";
import { PHONE_ROUTES } from "@/server/presentation/phone-routes";
import type { PhoneStreams } from "@/server/presentation/phone-streams";
import { NOT_FOUND } from "@/server/presentation/responses/errors";
import {
  phoneHandoverOfferRoutes,
  phoneHandoverRoutes,
} from "@/server/presentation/routes/phone-handover";
import {
  type PhoneEnv,
  phoneNotificationRoutes,
} from "@/server/presentation/routes/phone-notifications";
import { phoneSignInRoutes } from "@/server/presentation/routes/phone-sign-in";
import { jsonBody } from "@/server/presentation/routes/validators";
import { phoneSettingsBody } from "@/server/presentation/schemas/phones";

type PhoneApiOptions = {
  /** 今の入口の相手。開いていなければ null。 */
  readonly entry: () => PhoneEntry | null;
  readonly access: PhoneAccess;
  readonly registration: Pick<PhoneRegistration, "ask" | "collect">;
  /** この端末の登録を消す。流れている答えも切る。 */
  readonly remove: (id: string) => void;
  /** この端末の通知の入切。 */
  readonly push: Pick<PhonePush, "publicKey" | "subscribe" | "unsubscribe">;
  readonly streams: Pick<PhoneStreams, "follow">;
  /** 出す操作。省くと `PHONE_ROUTES` である。テストだけが渡す。 */
  readonly routes?: ReadonlySet<string>;
  readonly liftIdleTimeout?: (request: Request) => void;
  readonly inFlight?: Pick<InFlightWork, "begin">;
  /** 想定外の例外を書く口。 */
  readonly logError: LogEntryError;
};

const API_PREFIX = "/api";

// タスクの追加元と、人の判断(承認、やり直し、結果の確認、入力待ちへの回答、PR を閉じる、投稿の依頼、残った Issue の扱い)の入口を「デバイス」にする。本文の名乗り(`source`)は使わない。なくしたデバイスから足されたものや判断されたものを、後から見分けるためである。
function fromPhone(useCases: ApiUseCases): ApiUseCases {
  return {
    ...useCases,
    addWorkItem: (input, options) =>
      useCases.addWorkItem(input, { ...options, source: "phone" }),
    addWorkItemWithImages: (input, images, options) =>
      useCases.addWorkItemWithImages(input, images, {
        ...options,
        source: "phone",
      }),
    approveGateDocument: (document, workItemId, runId, input) =>
      useCases.approveGateDocument(document, workItemId, runId, {
        ...input,
        entry: "phone",
      }),
    redoGateDocument: (document, workItemId, runId, input) =>
      useCases.redoGateDocument(document, workItemId, runId, {
        ...input,
        entry: "phone",
      }),
    redoMockup: (workItemId, runId, input) =>
      useCases.redoMockup(workItemId, runId, { ...input, entry: "phone" }),
    confirmWorkItem: (id, input) =>
      useCases.confirmWorkItem(id, { ...input, entry: "phone" }),
    continueWorkItem: (id, input) =>
      useCases.continueWorkItem(id, { ...input, entry: "phone" }),
    completeNoChange: (id, input) =>
      useCases.completeNoChange(id, { ...input, entry: "phone" }),
    closeAndRetryWorkItem: (id, input) =>
      useCases.closeAndRetryWorkItem(id, { ...input, entry: "phone" }),
    closeAndCancelWorkItem: (id, input) =>
      useCases.closeAndCancelWorkItem(id, { ...input, entry: "phone" }),
    requestReviewPost: (id, input) =>
      useCases.requestReviewPost(id, { ...input, entry: "phone" }),
    decideLeftoverIssue: (id, input) =>
      useCases.decideLeftoverIssue(id, { ...input, entry: "phone" }),
  };
}

/**
 * デバイスの入口の、`/api` の下のアプリを作る。
 *
 * Mac の画面の API(`createApi`)を中に持ち、`PHONE_ROUTES` にある操作だけを渡す。ほかの操作は、鍵があっても 404 になる。
 * 中の API にも同じ検査と鍵の確かめを掛け、この外側の表だけに頼らない。
 *
 * 鍵の確かめの外にあるのは、登録を求める操作、許可されたかを聞く操作、引き継いだ鍵を受け取る操作の3つだけである。
 *
 * @param useCases 中の API の各ルートが呼ぶユースケース。
 * @param options 相手の確かめ、登録、取り外し、通知の入切、流れの切り方。
 * @returns デバイスの待ち受けの `/api` から `fetch` を呼ぶアプリ。
 */
export function createPhoneApi(
  useCases: ApiUseCases,
  options: PhoneApiOptions,
) {
  const { access, registration, streams, routes = PHONE_ROUTES } = options;
  const guard = phoneGuard(options.entry);
  const inner = createApi(fromPhone(useCases), {
    ...options,
    guard,
    authorize: (key) => access(key) !== null,
  });

  const app = new Hono<PhoneEnv>().basePath(API_PREFIX);
  app.use(guard);
  app.notFound((c) => c.json(NOT_FOUND, 404));
  app.onError(apiErrorHandler(options.logError));

  // 鍵の確かめより前に載せる。先に答えるルートには、後の middleware が掛からない。
  app.route("/", phoneSignInRoutes(registration));
  app.route("/", phoneHandoverRoutes(access));
  app.use(async (c, next) => {
    const key = bearerToken(c.req.header("Authorization"));
    const id = key === null ? null : access(key);
    if (key === null || id === null) return unauthorized(c);
    c.set("phoneId", id);
    c.set("phoneKey", key);
    await next();
    const answer = c.res;
    if (answer.body !== null) {
      c.res = undefined;
      // 答えを作っている間に、登録が外れたかもしれない。外れた後は、切る口がないので、流し始める前に、もう一度確かめる。
      if (access(key) === id) {
        c.res = streams.follow(id, answer);
      } else {
        await answer.body.cancel();
        c.res = unauthorized(c);
      }
    }
    return undefined;
  });

  app.route("/", phoneNotificationRoutes(options.push));
  app.route("/", phoneHandoverOfferRoutes());
  app.delete("/phone", (c) => {
    options.remove(c.get("phoneId"));
    return c.body(null, 204);
  });
  app.patch("/factory/settings", jsonBody(phoneSettingsBody), (c) => {
    // 確かめるために本文を読み終えたので、確かめた値から組み直す。長さは、組み直した本文に合わせる。
    const headers = new Headers(c.req.raw.headers);
    headers.delete("Content-Length");
    const body = JSON.stringify(c.req.valid("json"));
    return inner.fetch(
      new Request(c.req.raw.url, { method: "PATCH", headers, body }),
    );
  });
  // 中の API の並びのまま、出さない操作も足して、ここで 404 にする。
  // 出す操作だけを足すと、`/work-items/:id` のような形が、後から足した `/work-items/<名前>` まで通してしまう。
  for (const route of inner.routes) {
    if (route.method === "ALL") continue;
    const path = route.path.slice(API_PREFIX.length);
    const shown = routes.has(`${route.method} ${path}`);
    app.on(route.method, [path], async (c) =>
      shown ? inner.fetch(c.req.raw) : c.json(NOT_FOUND, 404),
    );
  }
  return app;
}
