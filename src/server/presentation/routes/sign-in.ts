import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import { jsonBody } from "@/server/presentation/routes/validators";
import { emptyBody } from "@/server/presentation/schemas/common";
import { signInKeyBody } from "@/server/presentation/schemas/sign-in";

// 鍵と番号は、どこにも残させない。
const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * アクセスキーのない画面が呼ぶ、サインインのルート。`createApi` は、鍵の確かめより前に置く。
 *
 * - `POST /sign-in/open`: この Mac の既定のブラウザで、番号を添えた画面を開く。番号は返さない。
 *   開いたら 204、前に開いてから間もなければ 429、この OS では開けなければ 501、開けなかったら 503
 * - `POST /sign-in/key`: 番号を、アクセスキーと取り替える。
 *   番号が使えなければ 400、違う番号が続いていれば 429
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function signInRoutes(useCases: ApiUseCases) {
  return new Hono()
    .post("/sign-in/open", jsonBody(emptyBody), async (c) => {
      const outcome = await useCases.signIn.openScreen();
      switch (outcome) {
        case "opened":
          return c.body(null, 204);
        case "too_soon":
          return c.json({ error: "Too Many Requests" }, 429);
        case "unsupported":
          return c.json({ error: "Not Implemented" }, 501);
        case "failed":
          return c.json({ error: "Service Unavailable" }, 503);
      }
    })
    .post("/sign-in/key", jsonBody(signInKeyBody), (c) => {
      const result = useCases.signIn.exchange(c.req.valid("json").code);
      switch (result.kind) {
        case "ok":
          return c.json({ key: result.key }, 200, NO_STORE);
        case "invalid":
          return c.json({ error: "Invalid Code" }, 400);
        case "limited":
          return c.json({ error: "Too Many Requests" }, 429);
      }
    });
}

/**
 * アクセスキーを持つ相手が、サインインの番号を作るルート(`POST /sign-in/codes`)。`afkctl open` が使う。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function signInCodeRoutes(useCases: ApiUseCases) {
  return new Hono().post("/sign-in/codes", jsonBody(emptyBody), (c) =>
    c.json({ code: useCases.signIn.issueCode() }, 201, NO_STORE),
  );
}
