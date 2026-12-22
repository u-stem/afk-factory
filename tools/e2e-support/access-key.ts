/**
 * e2e のサーバーのアクセスキーを、テストの API の呼び出しと、ブラウザに渡す。
 *
 * サーバーは本番モードで起こすので、本物と同じく鍵を求める。鍵は、隔離したサーバーが `XDG_DATA_HOME` の下に作ったファイルから読む。
 * 利用者の置き場の鍵は、読まない。
 */

import { ACCESS_KEY_STORAGE_KEY } from "@/client/lib/access-key";

// サーバーのオリジンごとの鍵。サーバーを起こし直すと、ポートと鍵が替わるので、そのたびに覚え直す。
const keys = new Map<string, string>();

/**
 * 起こしたサーバーの鍵を覚える。`apiOf` が添える。
 *
 * @param url サーバーの URL。
 * @param key そのサーバーのアクセスキー。
 */
export function rememberAccessKey(url: string, key: string): void {
  keys.set(new URL(url).origin, key);
}

/**
 * 覚えたサーバーの鍵。
 *
 * @param url サーバーの URL。
 * @returns 鍵。覚えていなければ undefined。
 */
export function accessKeyOf(url: string): string | undefined {
  return keys.get(new URL(url).origin);
}

/**
 * サインインしたブラウザの状態。Playwright の `storageState` に渡す。
 *
 * 鍵は、そのサーバーのオリジンの `localStorage` にだけ置く。
 *
 * @param url サーバーの URL。
 * @param key そのサーバーのアクセスキー。
 */
export function signedInState(url: string, key: string) {
  return {
    cookies: [],
    origins: [
      {
        origin: new URL(url).origin,
        localStorage: [{ name: ACCESS_KEY_STORAGE_KEY, value: key }],
      },
    ],
  };
}
