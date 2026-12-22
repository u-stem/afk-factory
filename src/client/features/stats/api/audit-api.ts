import type { StatsRange } from "@/client/features/stats/lib/stats-period";
import { createApiClient } from "@/client/lib/api-client";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import type { AuditProposals } from "@/shared/api-types";

// 同じオリジンの API を呼ぶ。`/api/audit-proposals` のような、オリジンからのパスになる。
const auditProposals = createApiClient<AppType>().api["audit-proposals"];

/**
 * 期間の、監査の数を読む。
 *
 * 期間は、統計の画面のほかのタブと同じ両端の日付で問い合わせる。
 * 応答には案も載るが、統計の画面は使わない。案は、改善案の画面が、期間を指定せずに読む。
 * 読み直しのたびに、サーバーへ問い合わせる。
 *
 * @param range 数える範囲。両端の日付は JST で、含む。区切りの単位は使わない。
 * @returns 期間の監査の数。
 * @throws 通信に失敗したときと、200 以外の応答のとき(`RequestFailure`)。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchAuditCounts(
  range: Pick<StatsRange, "since" | "until">,
): Promise<AuditProposals["audits"]> {
  const response = await sendRequest(() =>
    auditProposals.$get({
      query: { since: range.since, until: range.until },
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
