import { hc, type InferResponseType } from "hono/client";

import type { AppType } from "@/server/presentation/api";

// 同じオリジンの API を呼ぶ。`/api/factory` のような、オリジンからのパスになる。
const factory = hc<AppType>("/").api.factory;

/** ファクトリー全体の今の状態。設定、ログイン、利用の上限、進行中の作業項目などを含む。 */
export type Factory = InferResponseType<typeof factory.$get, 200>;

/**
 * ファクトリー全体の今の状態を読む。
 *
 * @returns ファクトリーの状態。
 * @throws 通信に失敗したときと、200 以外の応答のとき。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchFactory(): Promise<Factory> {
  const response = await factory.$get();
  // RPC の型には 200 しかないが、500 も届きうる。型で絞り込まれないよう、数値として比べる。
  const status: number = response.status;
  if (status !== 200) throw new Error(`Failed to load the factory: ${status}`);
  return response.json();
}
