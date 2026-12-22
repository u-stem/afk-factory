/**
 * e2e のパイプラインのテストが、サーバーの API を呼ぶための型付きのクライアント。
 *
 * 型は `AppType`(Hono RPC)から導く。ルートの名前、リクエストの本文、応答の項目が変わると、
 * 呼び出す側が型検査で落ちる。画面を開く前に、API の変更に気づくため。
 */

import { hc, type InferRequestType } from "hono/client";

import type { AppType } from "@/server/presentation/api";

import { accessKeyOf } from "./access-key";

/** API の1回の呼び出しを諦めるまでの時間。サーバーが止まっても、呼び出す側が止まらずに失敗にする。 */
export const REQUEST_TIMEOUT_MS = 12_000;

/**
 * サーバーの API を呼ぶクライアントを作る。
 *
 * ブラウザを通さないので Origin などのヘッダーが付かず、API のリクエストの検査を通る。
 * そのサーバーのアクセスキー(`rememberAccessKey`)を添える。
 *
 * @param baseUrl サーバーの URL。
 * @returns `/api` 以下のルートを、型付きで呼べるクライアント。
 */
export function apiOf(baseUrl: string) {
  return hc<AppType>(baseUrl, {
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const key = accessKeyOf(baseUrl);
      if (key !== undefined) headers.set("Authorization", `Bearer ${key}`);
      return fetch(input, {
        ...init,
        headers,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    },
  }).api;
}

/** ファクトリーの設定を変える API の本文。 */
export type PatchSettings = InferRequestType<
  ReturnType<typeof apiOf>["factory"]["settings"]["$patch"]
>["json"];

/** 状態と本文を読める応答。 */
type Readable = {
  readonly status: number;
  readonly text: () => Promise<string>;
};

/**
 * 応答の状態が、その値かを見分ける。
 *
 * ルートの応答に、その状態がなければ、絞り込んだ型が `never` になり、使う側が型検査で落ちる。
 */
function hasStatus<R extends Readable, S extends number>(
  response: R,
  status: S,
): response is Extract<R, { readonly status: S }> {
  return response.status === status;
}

/**
 * 呼び出しの応答が、期待した状態であることを確かめ、その状態の応答に絞って返す。
 *
 * @param pending 型付きのクライアントの呼び出し。
 * @param status 期待する状態。
 * @param label 失敗の理由に出す、呼び出しの名前。
 * @returns その状態の応答。
 * @throws 別の状態のとき。本文を添える。
 */
export async function expectStatus<R extends Readable, S extends number>(
  pending: Promise<R>,
  status: S,
  label: string,
): Promise<Extract<R, { readonly status: S }>> {
  const response = await pending;
  if (!hasStatus(response, status)) {
    throw new Error(
      `${label} failed: ${response.status} ${await response.text()}`,
    );
  }
  return response;
}
