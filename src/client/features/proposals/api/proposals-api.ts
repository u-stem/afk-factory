import { hc } from "hono/client";

import { settle } from "@/client/lib/api-result";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import type {
  AuditProposals,
  AuditProposalTreatment,
} from "@/shared/api-types";
import { noBody } from "@/shared/response-reading";

// 同じオリジンの API を呼ぶ。`/api/audit-proposals` のような、オリジンからのパスになる。
const auditProposals = hc<AppType>("/").api["audit-proposals"];

/**
 * 扱いが未決の案の数を読む。サイドバーの数に使う。
 *
 * 一覧の応答(根拠と監査の数を含む)は読まない。どの画面でも、読み直しのたびに呼ばれるため。
 * 数える案は、一覧(`fetchProposals`)が見せる案と同じである。
 *
 * @returns 未決の案の数。
 * @throws 通信に失敗したときと、200 以外の応答のとき(`RequestFailure`)。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchOpenProposalCount(): Promise<number> {
  const response = await sendRequest(() => auditProposals["open-count"].$get());
  // RPC の型には 200 しかないが、500 も届きうる。型で絞り込まれないよう、数値として比べる。
  const status: number = response.status;
  if (status !== 200) {
    throw new RequestFailure(
      `Failed to load the open proposal count: ${status}`,
    );
  }
  return (await response.json()).open;
}

/**
 * 監査の改善の案を、すべての期間について読む。
 *
 * 期間は指定しない。回数、重さ、最初と最後の日、根拠は、すべての期間で数える。
 * 改善の案の画面を開くたびと、読み直しのたびに、サーバーへ問い合わせる。扱いを変えた直後の読み直しで、前の扱いを返さないため。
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

/** 扱いを変えたときに、サーバーが作った作業項目。 */
type CreatedWorkItem = { readonly id: string; readonly number: number };

/** 案の扱いを変えた結果。成功したとき、`workItem` は作った作業項目で、作らなかったときは undefined。 */
type UpdateTreatmentResult =
  | { readonly ok: true; readonly workItem: CreatedWorkItem | undefined }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * 案の扱いを変える。失敗しても例外は投げず、理由を返す。画面が、見た目を戻して知らせるため。
 *
 * 設定に行き先があり、「対応する」にしたときは、サーバーが作業項目も作り、その項目を返す。
 *
 * @param number 案の番号。
 * @param treatment 新しい扱い。
 * @returns 成功か、失敗の理由。`not_found` は案がないとき、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答。作る項目が作業項目の決まりに合わなかった 400 も `server` にする。
 */
export async function updateAuditTreatment(
  number: number,
  treatment: AuditProposalTreatment,
): Promise<UpdateTreatmentResult> {
  // 本文が JSON として読めないときも、`server` にする。
  return settle(
    auditProposals[":number"].$patch({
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

/** 案から足す作業項目の下書き。 */
type ProposalDraftResult =
  | {
      readonly ok: true;
      readonly title: string;
      readonly description: string;
    }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

/**
 * 案から足す作業項目の、タイトルと説明の下書きを読む。失敗しても例外は投げず、理由を返す。画面が、トーストで知らせるため。
 *
 * 説明は、案を挙げた指摘の文を含む。サーバーが、監査の報告から作る。
 *
 * @param number 案の番号。
 * @returns 下書きか、失敗の理由。`not_found` は案がないとき、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答。
 */
export async function fetchProposalDraft(
  number: number,
): Promise<ProposalDraftResult> {
  // 本文が JSON として読めないときも、`server` にする。
  return settle(
    auditProposals[":number"].draft.$get({ param: { number: String(number) } }),
    {
      200: (payload) =>
        ({
          ok: true,
          title: payload.title,
          description: payload.description,
        }) as const,
      404: noBody({ ok: false, reason: "not_found" } as const),
    },
  );
}
