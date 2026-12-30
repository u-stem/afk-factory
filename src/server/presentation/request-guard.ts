import { createMiddleware } from "hono/factory";

import { HOST_IN_SANDBOX } from "@/server/domain/run-place";
import { isImageUpload } from "@/server/presentation/body-limit";

// ポートは比べない。`bun preview` と e2e が空いているポートでサーバーを起動するため。
// `localhost` は受けない。`::1` にも解決されうるので、そちらで待ち受けるほかのものが、画面と同じオリジンになれる。
// `localhost` で開いた画面は `127.0.0.1` へ移り、`afkctl` は置き換えてから送る。
const LOOPBACK_HOST = /^127\.0\.0\.1(?::\d+)?$/;

const PORT = /:\d+$/;
const SANDBOX_HOSTS: readonly string[] = [HOST_IN_SANDBOX, "localhost"];

// 引数の付いた `application/json; charset=utf-8` も受け付ける。
const JSON_CONTENT_TYPE = /^application\/json\s*(?:;|$)/i;

// 画像つきでタスクを足すルートだけが受ける。
const MULTIPART_CONTENT_TYPE = /^multipart\/form-data\s*;/i;

// 本文を送るメソッド。後から足したルートも守られるよう、PUT と PATCH も含める。
const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);

/**
 * 本文の型が、受けるものか。本文を持たないメソッドは、いつも true。
 *
 * CORS の事前確認を通らない `text/plain` などの送信を断るために使う。デバイスの入口の検査(`phone-guard.ts`)も、同じものを使う。
 *
 * @param request 検査する要求。本文は読まない。
 */
export function hasAcceptedContentType(request: Request): boolean {
  if (!BODY_METHODS.has(request.method)) return true;
  const accepted = isImageUpload(request.method, request.url)
    ? MULTIPART_CONTENT_TYPE
    : JSON_CONTENT_TYPE;
  return accepted.test(request.headers.get("Content-Type") ?? "");
}

/**
 * ブラウザを経由した攻撃から API を守る middleware を作る。
 *
 * ループバックだけで待ち受けていても、DNS rebinding や、別のサイトのページからの
 * 送信は届く。次の順に検査し、合わなければ本文を読まずに断る。
 *
 * 1. `Host` のホスト名が、受けるものでなければ 403
 * 2. `Origin` があり、`http://<Host>` と一致しなければ 403
 * 3. `Sec-Fetch-Site` があり、`same-origin` でなければ 403
 * 4. 本文を持つメソッド（POST、PUT、PATCH）で、`Content-Type` が `application/json` でなければ 415。
 *    CORS の事前確認を通らない `text/plain` などの送信を断るため。
 *    画像つきでタスクを足すルート(`isImageUpload`)だけは、`application/json` の代わりに `multipart/form-data` を求める。
 *    `multipart/form-data` も事前確認を通らないが、ブラウザは POST に `Origin` を付けるので、別のサイトからの送信は 2 で断る
 *
 * `Origin` も `Sec-Fetch-Site` もないリクエスト（ブラウザ以外から来るもの）は通す。
 * CORS のヘッダーは付けない。
 *
 * 前提として、API には状態を変える GET を作らない。
 * 古いブラウザは `Sec-Fetch-Site` を送らず、GET は `Origin` も付かないので、この middleware は GET を通す。
 *
 * @param accepts `Host` の値を受けるか。
 */
const guardOf = (accepts: (host: string) => boolean) =>
  createMiddleware(async (c, next) => {
    const forbidden = () => c.json({ error: "Forbidden" }, 403);

    const host = c.req.header("Host");
    if (host === undefined || !accepts(host)) {
      return forbidden();
    }
    const origin = c.req.header("Origin");
    if (origin !== undefined && origin !== `http://${host}`) {
      return forbidden();
    }
    const site = c.req.header("Sec-Fetch-Site");
    if (site !== undefined && site !== "same-origin") {
      return forbidden();
    }
    if (!hasAcceptedContentType(c.req.raw)) {
      return c.json({ error: "Unsupported Media Type" }, 415);
    }
    return next();
  });

const isLoopback = (host: string) => LOOPBACK_HOST.test(host);

/** 画面、CLI、MCP の入口の検査。`Host` は `127.0.0.1` だけを受ける。 */
export const requestGuard = guardOf(isLoopback);

/**
 * 実行のエージェントが呼ぶ入口の検査。VM の中のエージェントの要求も受ける。
 *
 * VM の中から `HOST_IN_SANDBOX` へ送った要求は、送り方によって、`Host` がそのまま届くことも、`localhost` に書き換わることもある。
 * sbx 0.57.0 では、Claude Code 2.1.358 の記録はそのまま、`curl` の要求は書き換わって届いた。
 * 起動ごとの接続の値で守っている入口にだけ使う。画面の入口が `localhost` を受けない理由は、`LOOPBACK_HOST` にある。
 */
export const agentRequestGuard = guardOf(
  (host) => isLoopback(host) || SANDBOX_HOSTS.includes(host.replace(PORT, "")),
);
