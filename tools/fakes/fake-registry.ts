/**
 * サーバーの足した依存の確かめに使わせる、偽の npm のレジストリと、外への通信の見張り。`bun preview` と e2e が使う。
 *
 * サーバーは、`package.json` に依存を足した変更を、PR まで進めることがある。
 * 足した依存の確かめは、npm のレジストリに問い合わせるので、そのままでは、本物のレジストリへ出る。
 * 偽のレジストリは、どの名前にも「古くて、よく知られたパッケージ」と答える。
 * 見張りは、サーバーの HTTP の通信の経由先にして、本物のレジストリへの問い合わせがあれば、失敗にする。
 */

import { createServer, type Socket } from "node:net";

/** 起動した偽のレジストリ。 */
export type FakeRegistry = {
  /** サーバーに渡す、レジストリの URL。 */
  readonly url: string;
  /** 問い合わせを受けたパッケージの名前。受けた順。 */
  readonly requested: readonly string[];
  readonly stop: () => Promise<void>;
};

/** 起動した、外への通信の見張り。 */
export type NetworkGuard = {
  /** サーバーの環境変数に書く、経由先の URL。 */
  readonly url: string;
  /** 見張りに届いた通信の、最初の行。届いた順。`CONNECT registry.npmjs.org:443 HTTP/1.1` のような行。 */
  readonly attempts: readonly string[];
  readonly stop: () => Promise<void>;
};

// 古くて、よく知られたパッケージの版と、最初に公開した年。
const VERSIONS = [
  ["1.0.0", 2015],
  ["2.0.0", 2016],
  ["3.0.0", 2018],
  ["4.0.0", 2020],
  ["5.0.0", 2022],
] as const;

// 公開の時刻。1月1日の0時にそろえる。起動のたびに変わらない。
function publishedAt(year: number): string {
  return `${year}-01-01T00:00:00.000Z`;
}

// 全版の記録。本物のレジストリの答えのうち、確かめが使う欄だけを持つ。
function packument(name: string): string {
  return JSON.stringify({
    name,
    "dist-tags": { latest: "5.0.0" },
    time: {
      created: publishedAt(2015),
      modified: publishedAt(2022),
      ...Object.fromEntries(
        VERSIONS.map(([version, year]) => [version, publishedAt(year)]),
      ),
    },
    versions: Object.fromEntries(VERSIONS.map(([version]) => [version, {}])),
  });
}

/**
 * 手元の空きポートで、偽のレジストリを起動する。
 *
 * `GET /<名前>` に、どの名前にも同じ形の全版の記録を返す。スコープつきの名前は、`/` が `%2F` で届く。
 *
 * @returns 起動した偽のレジストリ。
 */
export function startFakeRegistry(): FakeRegistry {
  const requested: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const name = decodeURIComponent(new URL(request.url).pathname.slice(1));
      requested.push(name);
      return new Response(packument(name), {
        headers: { "content-type": "application/json" },
      });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    requested,
    stop: async () => {
      await server.stop(true);
    },
  };
}

/**
 * 外への通信の見張りを起動する。
 *
 * サーバーの `HTTP_PROXY` と `HTTPS_PROXY` に、この見張りを書く。サーバーの通信が、ここに届く。
 * 届いた通信は、最初の行だけを覚えて、すぐに切る。何も返さないので、外へは出ない。
 * 手元の偽のレジストリは、`NO_PROXY` で経由先から外すので、ここには届かない。
 *
 * @returns 起動した見張り。
 */
export async function startNetworkGuard(): Promise<NetworkGuard> {
  const attempts: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.once("data", (chunk) => {
      attempts.push(chunk.toString("utf8").split("\r\n")[0] ?? "");
      socket.destroy();
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The network guard has no port");
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    attempts,
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        for (const socket of sockets) socket.destroy();
      }),
  };
}

/**
 * 見張りに、外への通信が届いていないことを確かめる。
 *
 * @param guard 見張り。
 * @throws 届いていれば、その行を並べて投げる。
 */
export function assertNoOutsideRequests(guard: NetworkGuard): void {
  if (guard.attempts.length === 0) return;
  throw new Error(
    `The server tried to reach outside the machine (the npm registry is faked, so nothing may go out):\n${guard.attempts.map((line) => `  ${line}`).join("\n")}`,
  );
}
