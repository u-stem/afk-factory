import { createApiClient } from "@/client/lib/api-client";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import type { AuditProposalDetail, AuditProposals } from "@/shared/api-types";

// 同じオリジンの API を呼ぶ。`/api/audit-proposals` のような、オリジンからのパスになる。
const auditProposals = createApiClient<AppType>().api["audit-proposals"];

/**
 * 監査の提案を、すべての期間について読む。
 *
 * 期間は指定しない。回数、重さ、最初と最後の日、根拠は、すべての期間で数える。
 * 提案の画面を開くたびと、読み直しのたびに、サーバーへ問い合わせる。
 *
 * @returns 回数の多い順の案。応答には期間の監査の数も載るが、この画面は使わない。
 * @throws 通信に失敗したときと、200 以外の応答のとき(`RequestFailure`)。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchProposals(): Promise<AuditProposals> {
  const response = await sendRequest(() => auditProposals.$get({ query: {} }));
  // RPC の型には 200 しかないが、400 や 500 も届きうる。
  if (response.status !== 200) {
    throw new RequestFailure(
      `Failed to load the audit proposals: ${response.status}`,
    );
  }
  return response.json();
}

/**
 * 提案1つを、案を挙げた指摘の文と一緒に読む。
 *
 * @param number 案の番号。
 * @returns 案の詳細。案がないか、案を挙げた指摘が1件も残っていなければ undefined。
 * @throws 通信に失敗したときと、200 と 404 以外の応答のとき(`RequestFailure`)。
 */
export async function fetchProposal(
  number: number,
): Promise<AuditProposalDetail | undefined> {
  const response = await sendRequest(() =>
    auditProposals[":number"].$get({ param: { number: String(number) } }),
  );
  // RPC の型には 200 と 404 しかないが、500 も届きうる。絞り込む前に数値として取っておく。
  const status: number = response.status;
  if (response.status === 200) return response.json();
  if (response.status === 404) return undefined;
  throw new RequestFailure(`Failed to load the audit proposal: ${status}`);
}
