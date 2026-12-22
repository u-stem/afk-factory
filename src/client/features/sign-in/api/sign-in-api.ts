import { createApiClient } from "@/client/lib/api-client";
import type { AppType } from "@/server/presentation/api";

const api = createApiClient<AppType>().api;

/**
 * 番号を、アクセスキーと取り替える。失敗しても例外は投げない。
 *
 * @param code URL で渡された番号。
 * @returns アクセスキー。取り替えられなければ undefined。
 */
export async function exchangeSignInCode(
  code: string,
): Promise<string | undefined> {
  const response = await api["sign-in"].key
    .$post({ json: { code } })
    .catch(() => undefined);
  if (response?.status !== 200) return undefined;
  return response.json().then(
    (body) => body.key,
    () => undefined,
  );
}

/**
 * ブラウザのタブを開いた結果。
 *
 * - `opened`: 開いた。直前に開いていて、続けて開かなかったときも同じである
 * - `unavailable`: サーバーが開けない
 * - `unreachable`: サーバーに届かないか、想定外の答えだった
 */
export type OpenSignInResult = "opened" | "unavailable" | "unreachable";

/**
 * サーバーに、番号を添えた画面を、この Mac の既定のブラウザで開くよう頼む。失敗しても例外は投げない。
 */
export async function openSignInScreen(): Promise<OpenSignInResult> {
  const response = await api["sign-in"].open
    .$post({ json: {} })
    .catch(() => undefined);
  const status: number = response?.status ?? 0;
  if (status === 204 || status === 429) return "opened";
  return status === 501 || status === 503 ? "unavailable" : "unreachable";
}

/**
 * サーバーが、アクセスキーなしで答えるか。
 *
 * 鍵を求めるサーバーでは、この約束は解決しない(`apiFetch`)。
 */
export async function answersWithoutKey(): Promise<boolean> {
  return api.factory.$get().then(
    (response) => response.ok,
    () => false,
  );
}
