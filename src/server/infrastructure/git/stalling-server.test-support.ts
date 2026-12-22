import { join } from "node:path";

// git の転送が止まるときを確かめるための、localhost の HTTP サーバー。
// git の「dumb」の HTTP(ファイルを返すだけの形)で、フォルダの下の bare リポジトリを配る。
// 配るリポジトリは、呼ぶ側が `git update-server-info` を済ませておく。

// `trickle` で、1度に送るバイト数と、間のミリ秒。合わせて毎秒20バイトで、止まってはいないが遅い。
// git のサーバーの合図(5秒ごとに5バイト)は、下限の毎秒1バイトの境目にあるが、この速さでは、その境目は確かめない。
const TRICKLE_BYTES = 4;
const TRICKLE_INTERVAL_MS = 200;

/**
 * - `no-answer`: 接続は受けるが、何も答えない
 * - `trickle`: 参照の一覧を、少しずつ送り続ける。ほかのファイルは、そのまま返す
 */
export type Transfer = "no-answer" | "trickle";

function trickled(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    async start(controller) {
      for (let at = 0; at < bytes.length; at += TRICKLE_BYTES) {
        controller.enqueue(bytes.subarray(at, at + TRICKLE_BYTES));
        await Bun.sleep(TRICKLE_INTERVAL_MS);
      }
      controller.close();
    },
  });
}

/**
 * `root` の下のリポジトリを配るサーバーを起こす。
 *
 * @param root 配るフォルダ。
 * @param transfer 答え方。
 * @returns `url` はリポジトリのフォルダの名前から URL を作る。`stop` は、答えていない接続も切って止める。
 */
export function serveRepositories(
  root: string,
  transfer: Transfer,
): {
  readonly url: (name: string) => string;
  readonly stop: () => void;
} {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    // 答えない接続を、サーバーの側から切らない。諦めるのが git の側であることを確かめるため。
    idleTimeout: 0,
    async fetch(request) {
      if (transfer === "no-answer") {
        return new Promise<Response>(() => {});
      }
      const { pathname } = new URL(request.url);
      const file = Bun.file(join(root, pathname));
      if (!(await file.exists())) {
        return new Response(null, { status: 404 });
      }
      return new Response(
        pathname.endsWith("/info/refs")
          ? trickled(await file.bytes())
          : await file.bytes(),
      );
    },
  });
  return {
    url: (name) => `http://127.0.0.1:${server.port}/${name}`,
    stop: () => {
      void server.stop(true);
    },
  };
}
