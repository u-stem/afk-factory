import { hc, type InferResponseType } from "hono/client";

import type { AppType } from "@/server/presentation/api";

// 同じオリジンの API を呼ぶ。`/api/products` のような、オリジンからのパスになる。
const products = hc<AppType>("/").api.products;

/** 1件のプロダクトの全体。登録したリポジトリを含む。 */
export type ProductDetail = InferResponseType<
  (typeof products)[":id"]["$get"],
  200
>;

/**
 * プロダクトを1件読む。
 *
 * @param id プロダクトの ID。URL から来た値で、UUID の形とは限らない。
 * @returns プロダクト。ない ID と、消したプロダクトなら undefined。
 * @throws 通信に失敗したときと、200 と 404 以外の応答のとき。
 */
export async function fetchProduct(
  id: string,
): Promise<ProductDetail | undefined> {
  // hono/client は値をそのまま URL に入れる。ルーターが復号した `..%2F` などが、別の API のパスにならないよう符号化する。
  const response = await products[":id"].$get({
    param: { id: encodeURIComponent(id) },
  });
  // RPC の型には 200 と 404 しかないが、500 も届きうる。絞り込む前に数値として取っておく。
  const status: number = response.status;
  if (response.status === 200) return response.json();
  if (response.status === 404) return undefined;
  throw new Error(`Failed to load the product: ${status}`);
}
