import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { RequestMergedAudit } from "@/server/application/request-merged-audit";
import type { FactorySettings } from "@/server/domain/factory-settings";

/** 終わっていない監査が上限に達していて、足さなかったこと。 */
type OpenAuditLimitReached = {
  readonly ok: false;
  readonly reason: "too_many_open_audits";
  /** 上限の数。 */
  readonly limit: number;
};

export type RequestMcpAudit = (
  id: string,
) => ReturnType<RequestMergedAudit> | OpenAuditLimitReached;

/**
 * MCP の入口が、完了したタスクの PR の監査を頼むユースケースを作る。
 *
 * 画面と CLI の操作(`createRequestMergedAudit`)と違い、終わっていない監査の数の上限(設定の `auditOpenItemLimit`)に従う。ファクトリーが自分で足す監査と同じ決まりである。
 * 任せたエージェントが、続けて多くの監査を足して、費用を使うのを防ぐためである。
 * 数えてから足すまでの間に await を挟まない。保存先は同期で、サーバーは1つのプロセスなので、上限を超えて足せない。
 *
 * @param deps 画面と同じ操作と、上限を読む設定と、終わっていない監査を数える保存先。
 * @returns 上限に達していれば `too_many_open_audits` と上限を、ほかは画面と同じ結果を返す関数。
 */
export function createRequestMcpAudit(deps: {
  readonly request: RequestMergedAudit;
  readonly settings: {
    get(): Pick<FactorySettings, "auditOpenItemLimit">;
  };
  readonly workItems: Pick<WorkItemRepository, "countUnfinishedBySource">;
}): RequestMcpAudit {
  return (id) => {
    const limit = deps.settings.get().auditOpenItemLimit;
    if (deps.workItems.countUnfinishedBySource("audit") >= limit) {
      return { ok: false, reason: "too_many_open_audits", limit };
    }
    return deps.request(id);
  };
}
