import type { Connectivity } from "@/server/application/ports/connectivity";

// つながるのを待つ長さ。
const CONNECT_TIMEOUT_MS = 10 * 1000;

/**
 * 相手への TCP の接続で確かめる `Connectivity` を作る。
 *
 * つないだら、何も送らずに切る。
 *
 * @param options `hostname` と `port` は、つなぐ相手。`timeoutMs` は、諦めるまでのミリ秒。
 */
export function createConnectivity({
  hostname,
  port,
  timeoutMs = CONNECT_TIMEOUT_MS,
}: {
  readonly hostname: string;
  readonly port: number;
  readonly timeoutMs?: number;
}): Connectivity {
  return {
    async reachable() {
      const { promise, resolve } = Promise.withResolvers<boolean>();
      const timer = setTimeout(() => resolve(false), timeoutMs);
      // 諦めた後につながっても切れるよう、接続の側で閉じる。
      const connected = (socket: Bun.Socket) => {
        socket.end();
        resolve(true);
      };
      // Bun は、`data` のない接続を断る。先に何か届いても、つながったことは同じである。
      Bun.connect({
        hostname,
        port,
        socket: { open: connected, data: connected },
      }).catch(() => resolve(false));
      try {
        return await promise;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
