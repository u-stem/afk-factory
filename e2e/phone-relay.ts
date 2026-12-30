/**
 * Tailscale Serve の代わりに、デバイスの画面の要求を、サーバーのソケットへ渡す中継。
 *
 * 本物は、HTTPS で受けて、`X-Forwarded-Host` と利用者の名前を付けてから渡す(docs/development/entries.md の「デバイスの入口」)。
 * ここでは、手元の HTTP で受けて、同じヘッダーを付ける。ブラウザが付ける `Origin` も、本物の画面のものに置き換える。
 * 名前は `phone.localhost` にする。`127.0.0.1` で開くと、画面が、Mac の画面とみなすためである。
 */

/** 起こした中継。 */
type PhoneRelay = {
  /** デバイスの画面を開く URL。 */
  readonly url: string;
  readonly stop: () => Promise<void>;
};

/**
 * 中継を起こす。
 *
 * @param socketPath サーバーのデバイスの入口のソケット。
 * @param owner 付ける名前と、利用者のログイン名。
 */
export function startPhoneRelay(
  socketPath: string,
  owner: { readonly host: string; readonly login: string },
): PhoneRelay {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 60,
    fetch: async (request) => {
      const { pathname, search, origin } = new URL(request.url);
      const headers = new Headers(request.headers);
      headers.set("X-Forwarded-Host", owner.host);
      headers.set("Tailscale-User-Login", owner.login);
      if (headers.get("Origin") === origin) {
        headers.set("Origin", `https://${owner.host}`);
      }
      const body = request.body === null ? undefined : await request.blob();
      return fetch(`http://localhost${pathname}${search}`, {
        unix: socketPath,
        method: request.method,
        headers,
        redirect: "manual",
        // 本物と同じく、圧縮された答えを、開かずに渡す。
        decompress: false,
        ...(body !== undefined && { body }),
      });
    },
  });
  return {
    url: `http://phone.localhost:${server.port}/`,
    stop: () => server.stop(true),
  };
}
