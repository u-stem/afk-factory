import { hc } from "hono/client";

import type { StatsRange } from "@/client/features/stats/lib/stats-period";
import { type ActionResult, toActionResult } from "@/client/lib/api-result";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import type {
  AuditProposals,
  AuditProposalTreatment,
} from "@/shared/api-types";

// 同じオリジンの API を呼ぶ。`/api/audit-proposals` のような、オリジンからのパスになる。
const auditProposals = hc<AppType>("/").api["audit-proposals"];

/**
 * 期間の、監査の数と、改善の案の一覧を読む。
 *
 * 期間は、統計の画面のほかのタブと同じ両端の日付で問い合わせる。
 * 読み直しのたびに、サーバーへ問い合わせる。扱いを変えた直後の読み直しで、前の扱いを返さないため。
 *
 * @param range 数える範囲。両端の日付は JST で、含む。区切りの単位は使わない。
 * @returns 監査の数と、回数の多い順の案。
 * @throws 通信に失敗したときと、200 以外の応答のとき(`RequestFailure`)。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchAuditProposals(
  range: Pick<StatsRange, "since" | "until">,
): Promise<AuditProposals> {
  const response = await sendRequest(() =>
    auditProposals.$get({
      query: { since: range.since, until: range.until },
    }),
  );
  // RPC の型には 200 しかないが、400 や 500 も届きうる。
  if (response.status !== 200) {
    throw new RequestFailure(
      `Failed to load the audit proposals: ${response.status}`,
    );
  }
  return response.json();
}

/**
 * 案の扱いを変える。失敗しても例外は投げず、理由を返す。画面が、見た目を戻して知らせるため。
 *
 * @param number 案の番号。
 * @param treatment 新しい扱い。
 * @returns 成功か、失敗の理由。`not_found` は案がないとき、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答。
 */
export async function updateAuditTreatment(
  number: number,
  treatment: AuditProposalTreatment,
): Promise<ActionResult> {
  // fetch が投げるのは、通信そのものが失敗したときだけである。
  const response = await auditProposals[":number"]
    .$patch({ param: { number: String(number) }, json: { treatment } })
    .catch(() => undefined);
  return toActionResult(response);
}
