import { useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";

import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { useRequestAuditAction } from "@/client/features/work-items/hooks/use-item-action";
import { auditCommandOf } from "@/client/features/work-items/lib/audit-command";

/** 監査の操作の名前と、始める関数。 */
export type AuditCommand = {
  readonly menuLabel: string;
  readonly paletteLabel: string;
  readonly start: () => Promise<void>;
};

/**
 * 詳細の「…」のメニューと ⌘K が共有する、監査の操作を返す。何をするかは `auditCommandOf` が決める。
 *
 * @param item タスクの ID、監査のタスクへのリンクと、監査を頼めるか。
 * @returns 操作。監査がなく、頼むこともできないときは undefined。
 */
export function useAuditCommand(
  item: Pick<WorkItemDetail, "id" | "audit" | "auditRequestable">,
): AuditCommand | undefined {
  const navigate = useNavigate();
  const { start: request } = useRequestAuditAction(item.id);
  const { audit, auditRequestable } = item;
  return useMemo(() => {
    const plan = auditCommandOf({ audit, auditRequestable });
    if (plan === undefined) return undefined;
    const { menuLabel, paletteLabel } = plan;
    if (plan.kind === "request") {
      return { menuLabel, paletteLabel, start: request };
    }
    const { id, tab } = plan;
    return {
      menuLabel,
      paletteLabel,
      start: () =>
        navigate({
          to: tab === "result" ? "/items/$id/result" : "/items/$id/runs",
          params: { id },
        }),
    };
  }, [audit, auditRequestable, navigate, request]);
}
