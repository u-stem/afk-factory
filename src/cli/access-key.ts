/**
 * サーバーへの要求に、アクセスキーを添える。
 *
 * 鍵は、サーバーが起動のときに作る(`src/server/infrastructure/access-key.ts`)。`afkctl` は読むだけである。
 * 場所と形はサーバーの写しで、食い違いは `access-key-parity.medium.test.ts` が見つける。
 * 鍵の値は、出力にも、引数にも、環境変数にも、エラーの文にも書かない。
 */

import { join } from "node:path";

import type { Transport } from "@/cli/client";
import { readFileLimited } from "@/cli/input";
import { dataHomeOf } from "@/cli/service/definition";

// サーバーが作る形(base64url の43文字と、終わりの改行)。ほかの形は、ヘッダーに入れない。
const KEY_FILE = /^([A-Za-z0-9_-]{43})\n?$/;

// 正しいファイルより大きい値。超えるファイルは、読み切らずに捨てる。
const KEY_FILE_MAX_BYTES = 128;

// 鍵を送る宛先は、サーバーが待ち受けるアドレスだけである。
// `localhost` は `::1` にも解決されうるので、含めない(`client.ts` の `parseBaseUrl` が置き換える)。
const SERVER_HOST = "127.0.0.1";

/**
 * アクセスキーのファイルの場所。
 *
 * @param env 環境変数。`XDG_DATA_HOME` を読む。
 * @param home ホームフォルダの絶対パス。
 * @param port サーバーのポート。
 */
export function accessKeyFile(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  port: number,
): string {
  return join(dataHomeOf(env, home), "access-keys", String(port));
}

/**
 * ポートのアクセスキーを読む関数を作る。
 *
 * サーバーは、更新が待っている間に鍵を作ることがあるので、呼ぶたびに読む。
 *
 * @param env 環境変数。`XDG_DATA_HOME` を読む。
 * @param home ホームフォルダの絶対パス。
 * @returns ポートを受けて鍵を返す関数。ファイルがないか、読めないか、形が違えば undefined。
 */
export function accessKeyReader(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): (port: number) => Promise<string | undefined> {
  return async (port) => {
    const read = await readFileLimited(
      accessKeyFile(env, home, port),
      KEY_FILE_MAX_BYTES,
    );
    return read.kind === "ok" ? KEY_FILE.exec(read.text)?.[1] : undefined;
  };
}

/**
 * `http` の URL の接続先のポート。鍵のファイルは、ポートごとにある。
 *
 * @returns ポートの番号。省かれていれば 80。
 */
export function portOf(url: URL): number {
  return url.port === "" ? 80 : Number(url.port);
}

// サーバーのアドレスへの http の宛先なら、そのポート。ほかの宛先と、読めない URL は undefined。
function loopbackPortOf(input: RequestInfo | URL): number | undefined {
  const url = URL.parse(input instanceof Request ? input.url : String(input));
  if (url?.protocol !== "http:" || url.hostname !== SERVER_HOST) {
    return undefined;
  }
  return portOf(url);
}

/**
 * `http://127.0.0.1` への要求に、宛先のポートの鍵を `Authorization: Bearer` で添える。
 *
 * 鍵がないときと、呼ぶ側が `Authorization` を書いたときは、そのまま送る。
 * 鍵を添える要求は、呼ぶ側が決めていなければ、リダイレクトに従わない。鍵を移し先へ送らないためである。
 * `Request` を渡したときは、その `redirect` の指定を使う。
 *
 * @param transport HTTP を送る関数。
 * @param readKey ポートの鍵を読む関数。
 */
export function withAccessKey(
  transport: Transport,
  readKey: (port: number) => Promise<string | undefined>,
): Transport {
  return async (input, init) => {
    const port = loopbackPortOf(input);
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    if (port === undefined || headers.has("Authorization")) {
      return await transport(input, init);
    }
    const key = await readKey(port);
    if (key === undefined) return await transport(input, init);
    headers.set("Authorization", `Bearer ${key}`);
    return await transport(input, {
      ...init,
      headers,
      redirect:
        init?.redirect ??
        (input instanceof Request ? input.redirect : "manual"),
    });
  };
}
