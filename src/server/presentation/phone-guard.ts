import { createMiddleware } from "hono/factory";

import { hasAcceptedContentType } from "@/server/presentation/request-guard";

/** デバイスの入口の相手。どちらも、Mac の画面で入口を開いたときに決まり、要求からは学ばない。 */
export type PhoneEntry = {
  /** Tailscale がこの Mac に付けた名前。ポートは含まない。 */
  readonly host: string;
  /** 持ち主の、Tailscale のログイン名。 */
  readonly login: string;
};

// 状態を変えないメソッド。ブラウザは、同じオリジンのこれらの要求に `Origin` を付けない。
const READ_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

/**
 * デバイスの入口に来た要求を検査する middleware。
 *
 * 入口は、持ち主だけが開けるソケットで、Tailscale Serve だけが要求を渡す。
 * Serve は、`X-Forwarded-Host` と `Tailscale-User-Login` を付け、相手が書いた同じ名前のヘッダーは捨てる。
 * 次の順に検査し、合わなければ、本文を読まずに断る。
 *
 * 1. 入口が開いていなければ 403
 * 2. Funnel(インターネットへの公開)を通った要求なら 403
 * 3. 名前が、この Mac の名前と違えば 403
 * 4. 利用者が、持ち主と違うか、分からなければ 403。Funnel とタグの付いた端末は、利用者を持たない
 * 5. `Origin` が、この入口の画面と違えば 403。状態を変える要求には、`Origin` を必ず求める
 * 6. `Sec-Fetch-Site` があり、`same-origin` でなければ 403
 * 7. 本文の型が合わなければ 415(`requestGuard` と同じ)
 *
 * ヘッダーは、断る条件にだけ使う。合っていても、鍵の確かめは省かない。
 * 同じアカウントで動くプログラムは、ソケットを開いて、ヘッダーを自由に書けるためである。
 *
 * @param entry 今の入口の相手を返す関数。開いていなければ null。
 * @returns デバイスの入口のアプリの、先頭に置く middleware。
 */
export function phoneGuard(entry: () => PhoneEntry | null) {
  return createMiddleware(async (c, next) => {
    const expected = entry();
    const origin = c.req.header("Origin");
    const site = c.req.header("Sec-Fetch-Site");
    const allowed =
      expected !== null &&
      c.req.header("Tailscale-Funnel-Request") === undefined &&
      c.req.header("X-Forwarded-Host") === expected.host &&
      c.req.header("Tailscale-User-Login") === expected.login &&
      (origin === undefined
        ? READ_METHODS.has(c.req.method)
        : origin === `https://${expected.host}`) &&
      (site === undefined || site === "same-origin");
    if (!allowed) return c.json({ error: "Forbidden" }, 403);
    if (!hasAcceptedContentType(c.req.raw)) {
      return c.json({ error: "Unsupported Media Type" }, 415);
    }
    return next();
  });
}
