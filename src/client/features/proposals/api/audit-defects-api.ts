import { createApiClient } from "@/client/lib/api-client";
import { settle } from "@/client/lib/api-result";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import type {
  AuditDefect,
  AuditDefectDetail,
  AuditProposalTreatment,
} from "@/shared/api-types";
import { noBody } from "@/shared/response-reading";

const auditDefects = createApiClient<AppType>().api["audit-defects"];

/**
 * 監査が見つけた不具合を、すべて読む。
 *
 * @returns 扱いによらず、新しい順の不具合。
 * @throws 通信に失敗したときと、200 以外の応答のとき(`RequestFailure`)。
 */
export async function fetchDefects(): Promise<readonly AuditDefect[]> {
  const response = await sendRequest(() => auditDefects.$get());
  // RPC の型には 200 しかないが、500 も届きうる。
  const status: number = response.status;
  if (status !== 200) {
    throw new RequestFailure(`Failed to load the audit defects: ${status}`);
  }
  return (await response.json()).defects;
}

/**
 * 監査が見つけた不具合1件を、根拠の文と一緒に読む。
 *
 * @param number 不具合の番号。
 * @returns 不具合の詳細。なければ undefined。
 * @throws 通信に失敗したときと、200 と 404 以外の応答のとき(`RequestFailure`)。
 */
export async function fetchDefect(
  number: number,
): Promise<AuditDefectDetail | undefined> {
  const response = await sendRequest(() =>
    auditDefects[":number"].$get({ param: { number: String(number) } }),
  );
  // RPC の型には 200 と 404 しかないが、500 も届きうる。絞り込む前に数値として取っておく。
  const status: number = response.status;
  if (response.status === 200) return response.json();
  if (response.status === 404) return undefined;
  throw new RequestFailure(`Failed to load the audit defect: ${status}`);
}

/**
 * 不具合の扱いを変える。失敗しても例外は投げず、理由を返す。画面が、トーストで知らせるため。
 *
 * 「タスクにする」(`accepted`)では、サーバーがタスクも追加し、そのタスクを返す。
 *
 * @param number 不具合の番号。
 * @param treatment 新しい扱い。
 * @returns 成功か、失敗の理由。生きているタスクがもうあれば、`workItem` は undefined。
 */
export async function updateDefectTreatment(
  number: number,
  treatment: AuditProposalTreatment,
) {
  return settle(
    auditDefects[":number"].$patch({
      param: { number: String(number) },
      json: { treatment },
    }),
    {
      200: (payload) => ({ ok: true, workItem: payload.workItem }) as const,
      204: noBody({ ok: true, workItem: undefined } as const),
      400: noBody({ ok: false, reason: "server" } as const),
      404: noBody({ ok: false, reason: "not_found" } as const),
    },
  );
}
