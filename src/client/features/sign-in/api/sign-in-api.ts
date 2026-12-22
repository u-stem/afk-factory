import {
  type OpenSignInResult,
  openSignInResult,
} from "@/client/features/sign-in/lib/open-result";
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
 * サーバーに、番号を添えた画面を、この Mac の既定のブラウザで開くよう頼む。失敗しても例外は投げない。
 */
export async function openSignInScreen(): Promise<OpenSignInResult> {
  const response = await api["sign-in"].open
    .$post({ json: {} })
    .catch(() => undefined);
  return openSignInResult(response?.status);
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
