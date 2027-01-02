import type { StatsQuery } from "@/client/features/stats/lib/stats-cache";
import { createApiClient } from "@/client/lib/api-client";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import type { AuditProposals } from "@/shared/api-types";

// 同じオリジンの API を呼ぶ。`/api/audit-proposals` のような、オリジンからのパスになる。
const auditProposals = createApiClient<AppType>().api["audit-proposals"];

/**
 * 期間と絞り込みの、監査の数を読む。
 *
 * 統計の画面のほかのタブと、同じ両端の日付と絞り込みで問い合わせる。
 * 応答には案も載るが、統計の画面は使わない。案は、提案の画面が、期間も絞り込みも指定せずに読む。
 * 読み直しのたびに、サーバーへ問い合わせる。
 *
 * @param query 数える範囲と絞り込み。両端の日付は JST で、含む。区切りの単位は使わない。
 * @returns 期間の監査の数。
 * @throws 通信に失敗したときと、200 以外の応答のとき(`RequestFailure`)。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchAuditCounts(
  query: Omit<StatsQuery, "by">,
): Promise<AuditProposals["audits"]> {
  const { since, until, product, repository } = query;
  const response = await sendRequest(() =>
    auditProposals.$get({
      query: { since, until, product, repository },
    }),
  );
  // RPC の型には 200 しかないが、400 や 500 も届きうる。
  if (response.status !== 200) {
    throw new RequestFailure(
      `Failed to load the audit counts: ${response.status}`,
    );
  }
  return (await response.json()).audits;
}
