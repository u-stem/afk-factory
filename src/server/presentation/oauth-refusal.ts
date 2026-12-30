import { APP_NAME } from "@/server/domain/app-name";

/**
 * OAuth を始めようとする MCP のクライアントへの答え。
 *
 * MCP のクライアントは、401 を受けると、認可の情報(`/.well-known/...`)を探し、なければ、同じサーバーの `/register` で
 * クライアントの登録を試みる。どれも画面の HTML に流すと、JSON の構文の誤りになり、理由が分からない。
 * 認可の情報は「ない」と答え、登録は、理由と次の手を OAuth の誤りの形で返す。公式の SDK のクライアントは、その文を含む誤りで終わる。
 * 確かめは、`oauth-refusal.medium.test.ts` にある。
 */

const MESSAGE = `${APP_NAME} does not use OAuth. Register this server again with the header \`Authorization: Bearer <access key>\`; the MCP page of the settings screen shows the exact form.`;

/** `Bun.serve` の `routes` に足すルート。画面の HTML の全部受けより前に置く。 */
export const OAUTH_REFUSAL_ROUTES = {
  "/.well-known/*": () =>
    Response.json({ error: "Not Found" }, { status: 404 }),
  "/register": () =>
    Response.json(
      { error: "invalid_request", error_description: MESSAGE },
      { status: 400 },
    ),
};
