import { createApiClient } from "@/client/lib/api-client";
import { settle } from "@/client/lib/api-result";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import type { AwaySummary, AwayView } from "@/shared/api-types";
import { noBody } from "@/shared/response-reading";

// 同じオリジンの API を呼ぶ。`/api/away` のような、オリジンからのパスになる。
const away = createApiClient<AppType>().api.away;

/** 離席を始めた結果。失敗しても例外は投げず、理由を返す。画面が、幕を出さずにトーストで知らせるため。 */
export type StartAwayResult =
  | { readonly ok: true; readonly away: AwayView }
  | { readonly ok: false; readonly reason: "network" | "server" };

/**
 * 離席を終えた結果。
 *
 * `rejected` は、サーバーが断ったとき(4xx)である。続いている離席にも終えた離席にも合わない ID(404)と、本文の形が合わなかったとき(400)を含む。
 * 押し直しても通らないので、画面は、読み込み直しを頼む。
 */
export type ReturnFromAwayResult =
  | { readonly ok: true; readonly summary: AwaySummary }
  | { readonly ok: false; readonly reason: "rejected" | "network" | "server" };

/**
 * 離席を始める。切れている自動進行も、サーバーが同じ書き込みの中で入れる。
 *
 * 続いている離席があれば、何も変えずにその様子が返る。
 *
 * @returns 続いている離席の様子か、失敗の理由。
 */
export async function startAway(): Promise<StartAwayResult> {
  return settle(away.$post({ json: {} }), {
    200: (view) => ({ ok: true, away: view }) as const,
    // 本文の形が合わなかったときの 400 も、画面にとっては失敗である。
    400: noBody({ ok: false, reason: "server" } as const),
  });
}

/**
 * 離席を終える。
 *
 * 終えた離席の ID なら、何も変えずに、その要約が返る(同じ終了の2回目と、ほかのタブが先に終えたとき)。
 *
 * @param id 終える離席の ID。幕が出ているときに読んだもの。
 * @returns 終えた離席の要約か、失敗の理由。
 */
export async function returnFromAway(
  id: string,
): Promise<ReturnFromAwayResult> {
  return settle(away.return.$post({ json: { id } }), {
    200: (summary) => ({ ok: true, summary }) as const,
    400: noBody({ ok: false, reason: "rejected" } as const),
    404: noBody({ ok: false, reason: "rejected" } as const),
  });
}

/**
 * 最後に終えた離席の要約を読む。「おかえり」の画面の loader が読む。
 *
 * @returns 要約。終えた離席がなければ null。
 * @throws 通信に失敗したときと、200 以外の応答のとき(`RequestFailure`)。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchLastAway(): Promise<AwaySummary | null> {
  const response = await sendRequest(() => away.last.$get());
  // RPC の型には 200 しかないが、500 も届きうる。型で絞り込まれないよう、数値として比べる。
  const status: number = response.status;
  if (status !== 200) {
    throw new RequestFailure(`Failed to load the last away: ${status}`);
  }
  return response.json();
}
