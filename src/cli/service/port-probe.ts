import { connect } from "node:net";

// つなぐのを待つ時間の上限(ミリ秒)。127.0.0.1 なら、すぐに答える。答えないのは、待ち受けが詰まっているときである。
const CONNECT_TIMEOUT_MS = 1000;

/** `isPortHeld` が使う、つなぐ道具のうち、使う部分。 */
type Connection = {
  readonly once: (event: "connect" | "error", listener: () => void) => unknown;
  readonly destroy: () => unknown;
};

/** `isPortHeld` のオプション。テストが、つなぐ道具と待つ時間を替える。 */
type ProbeOptions = {
  readonly timeoutMs?: number;
  readonly open?: (port: number) => Connection;
};

/**
 * 127.0.0.1 の、そのポートで、だれかが待ち受けているかを調べる。
 *
 * つないで、すぐに切る。何も送らない。つながれば待ち受けがあり、拒まれれば空いている。
 * 時間内に答えがないときは、待ち受けが詰まっているとみなして、使われているとする。
 *
 * @param port 調べるポート。
 * @param options `timeoutMs` は待つ時間の上限(ミリ秒)。`open` はつなぐ道具。
 */
export function isPortHeld(
  port: number,
  options: ProbeOptions = {},
): Promise<boolean> {
  const open =
    options.open ?? ((target) => connect({ host: "127.0.0.1", port: target }));
  return new Promise((resolve) => {
    const connection = open(port);
    const timer = setTimeout(
      () => finish(true),
      options.timeoutMs ?? CONNECT_TIMEOUT_MS,
    );
    function finish(held: boolean) {
      clearTimeout(timer);
      connection.destroy();
      resolve(held);
    }
    connection.once("connect", () => finish(true));
    connection.once("error", () => finish(false));
  });
}
